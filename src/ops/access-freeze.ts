// O núcleo dos GATILHOS DE LISTA POSITIVA do central (auth-api:AUTH.E2.P4, mudança 11; D-AU27, D-AU28): `scripts/access-freeze.ts` e a
// suíte ao vivo. Lê `ops/access-freeze-central.sql`, troca os marcadores e cria os 12 gatilhos `tg_auth_a2_<tabela>_bi/bu/bd`; confere
// cada um pelo NOME e pelo CORPO normalizado em `information_schema.TRIGGERS` (PADROES §11 regra 15).
import fs from 'fs'
import path from 'path'
import type { Connection } from 'mysql2/promise'

export const ACCESS_FREEZE_FILE = path.resolve(__dirname, '..', '..', 'ops', 'access-freeze-central.sql')
/** As 4 tabelas: o REGISTRO (3) e o VÍNCULO. */
export const FROZEN_TABLES = ['tb_privilege', 'tb_interface', 'tb_interface_has_privilege', 'tb_institution_has_user'] as const
export const FROZEN_TRIGGERS: readonly string[] = FROZEN_TABLES.flatMap(t => ['bi', 'bu', 'bd'].map(e => `tg_auth_a2_${t}_${e}`))
export const FROZEN_MESSAGE = 'AUTH_A2_ACCESS_FROZEN'

const CENTRAL_RE = /^(setes_central|auth_api_adv[a-z0-9_]*)$/
const ACCOUNT_RE = /^[a-z_][a-z0-9_]{0,31}$/

export interface AccessFreezeOptions { central: string; auth: string; migration: string; sync: string | null; apply: boolean }

/** Lista FECHADA: `--central <banco> --auth <conta> --migration <conta> [--sync <conta>] [--vai]`. Sem `--vai` é ensaio. */
export function parseAccessFreezeArgs(argv: readonly string[]): AccessFreezeOptions | { errors: string[] } {
  const errors: string[] = []
  const v: Record<string, string> = {}
  let apply = false
  const seen = new Set<string>()
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (seen.has(a)) { errors.push(`argumento repetido: ${a}`); continue }
    seen.add(a)
    if (['--central', '--auth', '--migration', '--sync'].includes(a)) v[a] = argv[++i] ?? ''
    else if (a === '--vai') apply = true
    else errors.push(`argumento desconhecido: ${a}`)
  }
  const central = v['--central'] ?? '', auth = v['--auth'] ?? '', migration = v['--migration'] ?? ''
  const sync = v['--sync'] === undefined ? null : v['--sync']
  if (!CENTRAL_RE.test(central)) errors.push('--central: setes_central, ou o central falso auth_api_adv*')
  if (!ACCOUNT_RE.test(auth)) errors.push('--auth: a conta de serviço da auth-api (ex.: auth_api)')
  if (!ACCOUNT_RE.test(migration)) errors.push('--migration: a conta de migração')
  if (sync !== null && !ACCOUNT_RE.test(sync)) errors.push('--sync: a conta do setes-sync')
  const accounts = [auth, migration, ...(sync === null ? [] : [sync])]
  if (new Set(accounts).size !== accounts.length) errors.push('as contas da lista precisam ser distintas')
  return errors.length ? { errors } : { central, auth, migration, sync, apply }
}

/** As instruções do arquivo com os marcadores trocados (separador: linha `$$`). */
export function accessFreezeStatements(opts: AccessFreezeOptions, sql = fs.readFileSync(ACCESS_FREEZE_FILE, 'utf8')): string[] {
  const parsed = parseAccessFreezeArgs(['--central', opts.central, '--auth', opts.auth, '--migration', opts.migration,
    ...(opts.sync === null ? [] : ['--sync', opts.sync])])
  if ('errors' in parsed) throw new Error(parsed.errors.join('; '))
  return sql.replace(/^--.*$/gm, '').split(/^\$\$\s*$/m).map(s => s.trim()).filter(Boolean).map(s => s
    .split('__CENTRAL__').join(opts.central)
    .split('__ALLOWED__').join(`'${opts.auth}', '${opts.migration}'`)
    .split('__SYNC__').join(opts.sync === null ? "''" : `'${opts.sync}'`))
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim()

/** O corpo esperado de cada gatilho (o `BEGIN … END` do CREATE), normalizado. */
export function expectedTriggerBodies(opts: AccessFreezeOptions): Map<string, { table: string; timing: string; event: string; body: string }> {
  const out = new Map<string, { table: string; timing: string; event: string; body: string }>()
  for (const stmt of accessFreezeStatements(opts)) {
    const m = /^CREATE TRIGGER `[^`]+`\.`([^`]+)` (BEFORE) (INSERT|UPDATE|DELETE) ON `[^`]+`\.`([^`]+)` FOR EACH ROW\s+([\s\S]+)$/.exec(stmt)
    if (m) out.set(m[1], { timing: m[2], event: m[3], table: m[4], body: norm(m[5]) })
  }
  return out
}

/** Cria (ou recria) os 12 gatilhos. Devolve os nomes. */
export async function installAccessFreeze(conn: Pick<Connection, 'query'>, opts: AccessFreezeOptions): Promise<string[]> {
  for (const stmt of accessFreezeStatements(opts)) await conn.query(stmt)
  return [...FROZEN_TRIGGERS]
}

/** Confere no banco (filtro por `EVENT_OBJECT_SCHEMA`, como a sonda do fato — `cutover-probe.ts`): cada gatilho pelo nome, tabela, momento, evento e CORPO. Devolve as divergências (vazio = em dia). */
export async function verifyAccessFreeze(conn: Pick<Connection, 'query'>, opts: AccessFreezeOptions): Promise<string[]> {
  const [rows] = await conn.query(
    `SELECT TRIGGER_NAME AS name, EVENT_OBJECT_TABLE AS tbl, ACTION_TIMING AS timing, EVENT_MANIPULATION AS event, ACTION_STATEMENT AS body
       FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA = ? AND TRIGGER_NAME LIKE 'tg\\_auth\\_a2\\_%'`, [opts.central])
  const found = new Map((rows as any[]).map(r => [String(r.name), r]))
  const problems: string[] = []
  for (const [name, exp] of expectedTriggerBodies(opts)) {
    const r = found.get(name)
    if (!r) { problems.push(`${name}: ausente`); continue }
    if (r.tbl !== exp.table || r.timing !== exp.timing || r.event !== exp.event) problems.push(`${name}: tabela/momento/evento divergem`)
    else if (norm(String(r.body)) !== exp.body) problems.push(`${name}: corpo diverge`)
    found.delete(name)
  }
  for (const name of found.keys()) problems.push(`${name}: sobra (não é da lista)`)
  return problems
}
