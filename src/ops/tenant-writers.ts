// O núcleo do instalador das procedures da D-AU26 (auth-api:AUTH.E2.P4, mudança 7): `scripts/tenant-writers.ts` e a suíte ao vivo.
// Lê `ops/tenant-writers.sql`, troca os marcadores e cria as procedures com `STRICT_ALL_TABLES` na sessão.
import { STRICT_SESSION_SQL } from 'setes-db/session'
import fs from 'fs'
import path from 'path'
import type { Connection } from 'mysql2/promise'
import { DISPOSABLE_SCHEMA_PREFIX } from '../db/tenant-schema'

export const TENANT_WRITERS_FILE = path.resolve(__dirname, '..', '..', 'ops', 'tenant-writers.sql')
export const TENANT_WRITER_PROCEDURES = ['sp_atw_assert', 'sp_license_lock', 'sp_license_upsert', 'sp_license_insert_missing', 'sp_user_privilege_set'] as const
/** A cláusula que abre a cópia da suíte — só com `--allow-disposable`. O mesmo prefixo do validador do serviço. */
export const DISPOSABLE_CLAUSE = `OR LEFT(v_schema, ${DISPOSABLE_SCHEMA_PREFIX.length}) = '${DISPOSABLE_SCHEMA_PREFIX}'`

const HOUSE_RE = /^(auth_api|auth_api_adv[a-z0-9_]*)$/
const DEFINER_RE = /^([a-z_][a-z0-9_]{0,31})@([a-z0-9_.%-]{1,60})$/

export interface TenantWritersOptions { house: string; definer: string; allowDisposable: boolean }

/** Lista FECHADA de argumentos: `--house <banco> --definer <conta@host> [--allow-disposable]`. */
export function parseTenantWritersArgs(argv: readonly string[]): TenantWritersOptions | { errors: string[] } {
  const errors: string[] = []
  let house = '', definer = '', allowDisposable = false
  const seen = new Set<string>()
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (seen.has(a)) { errors.push(`argumento repetido: ${a}`); continue }
    seen.add(a)
    if (a === '--house') house = argv[++i] ?? ''
    else if (a === '--definer') definer = argv[++i] ?? ''
    else if (a === '--allow-disposable') allowDisposable = true
    else errors.push(`argumento desconhecido: ${a}`)
  }
  if (!HOUSE_RE.test(house)) errors.push('--house: o banco da casa (auth_api, ou a cópia auth_api_adv*)')
  if (!DEFINER_RE.test(definer)) errors.push('--definer: conta@host (ex.: auth_api_tenant_writer@localhost)')
  return errors.length ? { errors } : { house, definer, allowDisposable }
}

/** As instruções do arquivo, com os marcadores trocados (separador: linha `$$`). */
export function tenantWritersStatements(opts: TenantWritersOptions, sql = fs.readFileSync(TENANT_WRITERS_FILE, 'utf8')): string[] {
  const parsed = parseTenantWritersArgs(['--house', opts.house, '--definer', opts.definer, ...(opts.allowDisposable ? ['--allow-disposable'] : [])])
  if ('errors' in parsed) throw new Error(parsed.errors.join('; '))
  const [, user, host] = DEFINER_RE.exec(opts.definer)!
  return sql.replace(/^--.*$/gm, '').split(/^\$\$\s*$/m).map(s => s.trim()).filter(Boolean).map(s => s
    .split('__HOUSE__').join(opts.house)
    .split('__DEFINER__').join(`'${user}'@'${host}'`)
    .split('__DISPOSABLE__').join(opts.allowDisposable ? DISPOSABLE_CLAUSE : ''))
}

/** Cria (ou recria) as procedures. Devolve os nomes. */
export async function installTenantWriters(conn: Pick<Connection, 'query'>, opts: TenantWritersOptions): Promise<string[]> {
  await conn.query(STRICT_SESSION_SQL)   // o modo da casa (setes-db/session): a procedure guarda o modo da criação
  for (const stmt of tenantWritersStatements(opts)) await conn.query(stmt)
  return [...TENANT_WRITER_PROCEDURES]
}

/**
 * Confere as procedures instaladas (auth-api:AUTH.E2.P7.T10, o (c) do ato da janela): os nomes de TENANT_WRITER_PROCEDURES, nem mais nem
 * menos, cada uma com o DEFINER pedido e `SQL SECURITY DEFINER`, lidos em `information_schema.ROUTINES` (o modo da sessão de criação
 * fica de fora: `sql-fence.test.ts` proíbe o nome dele no código). Devolve os problemas; vazio = conferido.
 */
export async function verifyTenantWriters(conn: Pick<Connection, 'query'>, opts: TenantWritersOptions): Promise<string[]> {
  const parsed = parseTenantWritersArgs(['--house', opts.house, '--definer', opts.definer, ...(opts.allowDisposable ? ['--allow-disposable'] : [])])
  if ('errors' in parsed) throw new Error(parsed.errors.join('; '))
  const [rows] = await conn.query(
    `SELECT ROUTINE_NAME AS name, DEFINER AS definer, SECURITY_TYPE AS security
       FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? AND ROUTINE_TYPE = 'PROCEDURE' ORDER BY ROUTINE_NAME`, [opts.house]) as unknown as [
    { name: string; definer: string; security: string }[]]
  const problems: string[] = []
  const found = new Map(rows.map(r => [String(r.name), r]))
  for (const name of TENANT_WRITER_PROCEDURES) {
    const r = found.get(name)
    if (!r) { problems.push(`${opts.house}.${name}: ausente`); continue }
    if (String(r.definer) !== opts.definer) problems.push(`${opts.house}.${name}: DEFINER ${r.definer}, esperado ${opts.definer}`)
    if (String(r.security) !== 'DEFINER') problems.push(`${opts.house}.${name}: SQL SECURITY ${r.security}, esperado DEFINER`)
  }
  for (const name of found.keys()) {
    if (!(TENANT_WRITER_PROCEDURES as readonly string[]).includes(name)) problems.push(`${opts.house}.${name}: procedure fora da lista`)
  }
  return problems
}
