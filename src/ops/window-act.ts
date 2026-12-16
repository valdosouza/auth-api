// O ATO DA JANELA da A2 (auth-api:AUTH.E2.P7.T10; D-AU32, D-AU35, D-AU50, D-AU52, D-AU57; ficha `ficha-auth-e2-p7-gates-passeio-publicacao.md`
// §6 item 7) — o núcleo de `scripts/window-act.ts` e da suíte ao vivo. ENSAIO por padrão: confere as pré-condições, mostra o que faria e
// roda o ato da credencial sem gravar; com `apply` aplica, NESTA ORDEM, e para no primeiro problema:
//   (a) as pré-condições (o dump e o retrato dos GRANT, as contas, os seis gatilhos da 091 em todo cliente vivo, o setes-api parado, a
//       conta-dona travada, nenhuma linha local ou anônima da conta do serviço, o fato ainda NULL) — RECUSA se faltar uma;
//   (b) admin: o §1 (REVOKE + GRANT da conta do serviço), o §2d(d) (a conta-dona no banco da casa) e o §2e (a dona travada das views),
//       cada um conferido por SHOW GRANTS contra as constantes deste arquivo (o mesmo texto do `ops/grants.sql`, pela cerca);
//   (c) admin: as procedures da D-AU26 com a conta-dona de DEFINER, conferidas;
//   (d) migração da casa: os gatilhos de lista positiva do central (`ops/access-freeze-central.sql`), conferidos;
//   (e) admin: as views do central (etapa `window`) com a dona travada de DEFINER, conferidas, lidas uma vez cada e o DEFINER conferido;
//   (f) a conta de migração da auth-api: o ato da credencial refeito (`migrateCredentials`);
//   (g) migração da casa: os pares (tela, CONFIGURAR) que a D-AU29 deriva e a declaração não exige saem do registro (`deleted = 'S'`);
//   (h) admin, só lendo: as conferências de GRANT e a das estruturais (cada estabelecimento vivo tem o schema, as duas tabelas e um nome
//       que a regra das procedures aceita);
//   (i) o FATO, por último, pela conta de migração da auth-api, só se (b)–(h) conferem.
// Na suíte ao vivo os mesmos passos rodam em gêmeos descartáveis (`auth_api_adv*`), com as contas trocadas (WindowAccounts).
import fs from 'fs'
import type { Connection } from 'mysql2/promise'
import { CENTRAL_READS, CENTRAL_WRITES } from '../login/central-readiness'
import { CREDENTIAL_ACT_READS, migrateCredentials, type MigrationReport } from '../migration/credentials'
import { installTenantWriters, verifyTenantWriters } from './tenant-writers'
import { installAccessFreeze, verifyAccessFreeze } from './access-freeze'
import { installAccessViews, verifyAccessViews, missingPrerequisites, STAGE_VIEWS } from './access-views'
import { readCatalogFacts, registryCatalogProblems } from '../registry/registry-catalog'
import { loadRegistryDeclaration } from '../registry/declaration'
import { canonicalKey } from '../registry/registry-guard'
import { isTenantSchema, type TenantSchemaPolicy } from '../db/tenant-schema'
import { MIGRATION_ACCOUNT } from '../db/migration-account'

/** Os seis gatilhos de congelamento que a migration 091 do setes-api cria em cada schema de cliente (escolha 15; cerca
 *  `src/fence/window-act-triggers.fence.test.ts` contra a 091 da irmã). */
export const TENANT_FREEZE_TRIGGERS: readonly string[] = Object.freeze(
  ['tb_institution_has_interface', 'tb_user_has_privilege'].flatMap(t => ['bi', 'bu', 'bd'].map(e => `tg_auth_a2_${t}_${e}`)))

/** As duas tabelas de cada cliente que as procedures escrevem (a conferência das estruturais). */
export const TENANT_WRITE_TABLES: readonly string[] = Object.freeze(['tb_institution_has_interface', 'tb_user_has_privilege'])

/** O id do CONFIGURAR (o par que a D-AU29 deriva). */
const CONFIGURE_ID = 11

export interface Account { user: string; host: string }
export const accountSql = (a: Account): string => `'${a.user}'@'${a.host}'`
const ACCOUNT_RE = /^[a-z_][a-z0-9_]{0,31}$/
const HOST_RE = /^[a-z0-9_.%-]{1,60}$/

/** As contas do ato. Na janela, as da produção; nos gêmeos da suíte, trocadas (a administrativa faz a migração da casa e a dona das views). */
export interface WindowAccounts {
  service: Account        // a conta do SERVIÇO (§1)
  migration: Account      // a de MIGRAÇÃO da auth-api (§1b): o ato da credencial e o fato
  owner: Account          // a CONTA-DONA das procedures (§2d)
  viewDefiner: Account    // a DONA das views do central (§2e)
  setesApi: Account       // a conta do setes-api (só confere que existe)
  setesMigration: Account // a migração da CASA: os gatilhos do central e o registro
  setesSync: Account      // a do sync (o ramo `kind = 'SYNC'` dos gatilhos do central)
}

export const PRODUCTION_ACCOUNTS: WindowAccounts = Object.freeze({
  service: { user: 'auth_api', host: '%' },
  migration: { user: MIGRATION_ACCOUNT, host: '%' },
  owner: { user: 'auth_api_tenant_writer', host: 'localhost' },
  viewDefiner: { user: 'auth_api_view_definer', host: 'localhost' },
  setesApi: { user: 'setes_api', host: '%' },
  setesMigration: { user: 'setes_migration', host: '%' },
  setesSync: { user: 'setes_sync', host: '%' },
})

// ── o texto dos GRANT da janela (o mesmo do `ops/grants.sql`, comentado lá — cerca `src/__tests__/window-act.test.ts`) ─────────────

/** §1: a conta do serviço no banco da casa, depois da janela. */
export const serviceHouseGrant = (auth: string, a: Account = PRODUCTION_ACCOUNTS.service): string =>
  `GRANT SELECT, INSERT, UPDATE, DELETE, EXECUTE ON \`${auth}\`.* TO ${accountSql(a)}`
export const serviceHouseRevoke = (auth: string, a: Account = PRODUCTION_ACCOUNTS.service): string =>
  `REVOKE ALL PRIVILEGES ON \`${auth}\`.* FROM ${accountSql(a)}`

/** §2d (d): a conta-dona lê o fato e executa o validador (o CALL interno das procedures é conferido contra o DEFINER). */
export const ownerWindowGrants = (auth: string, a: Account = PRODUCTION_ACCOUNTS.owner): string[] => [
  `GRANT SELECT ON \`${auth}\`.\`tb_access_write_cutover\` TO ${accountSql(a)}`,
  `GRANT EXECUTE ON \`${auth}\`.* TO ${accountSql(a)}`,
]

/** §2e: o que o texto das views do central LÊ (`src/access-views/text.ts`, etapa `window`) — por coluna; em `tb_user`, só id, active e
 *  deleted (nunca a senha antiga); a `vw_interface_catalog` inteira (a view do par a lê). Cerca: o texto ⊂ esta lista e esta ⊂ o texto. */
export const VIEW_DEFINER_CENTRAL_READS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  tb_interface:               ['id', 'i18n_key', 'deleted'],
  tb_institution_has_user:    ['tb_user_id', 'tb_institution_id', 'kind', 'active', 'deleted'],
  tb_user:                    ['id', 'active', 'deleted'],
  tb_institution:             ['id', 'schema_name', 'active', 'deleted'],
  tb_privilege:               ['id', 'description', 'deleted'],
  tb_interface_has_privilege: ['tb_interface_id', 'tb_privilege_id', 'active', 'deleted'],
  tb_interface_has_config:    ['tb_interface_id', 'deleted'],
  tb_interface_has_field:     ['tb_interface_id', 'deleted'],
})
export const VIEW_DEFINER_CENTRAL_VIEWS: readonly string[] = Object.freeze(['vw_interface_catalog'])
export const VIEW_DEFINER_AUTH_READS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  tb_user_credential: ['tb_user_id', 'password_set_at', 'deleted'],
})
/** O hash da dona das views: 40 dígitos hexadecimais SORTEADOS (nenhuma senha os produz conhecidamente) — molde da conta-dona, §2d (b). */
export const VIEW_DEFINER_HASH = '*02C703487416C28619DAF3A3093C0CE6044C15EC'

export function viewDefinerStatements(central: string, auth: string, a: Account = PRODUCTION_ACCOUNTS.viewDefiner): string[] {
  const cols = (cs: readonly string[]) => cs.map(c => `\`${c}\``).join(', ')
  return [
    `CREATE USER IF NOT EXISTS ${accountSql(a)} IDENTIFIED BY PASSWORD '${VIEW_DEFINER_HASH}' ACCOUNT LOCK`,
    `ALTER USER ${accountSql(a)} ACCOUNT LOCK`,
    ...Object.entries(VIEW_DEFINER_CENTRAL_READS).map(([t, cs]) => `GRANT SELECT (${cols(cs)}) ON \`${central}\`.\`${t}\` TO ${accountSql(a)}`),
    ...VIEW_DEFINER_CENTRAL_VIEWS.map(v => `GRANT SELECT ON \`${central}\`.\`${v}\` TO ${accountSql(a)}`),
    ...Object.entries(VIEW_DEFINER_AUTH_READS).map(([t, cs]) => `GRANT SELECT (${cols(cs)}) ON \`${auth}\`.\`${t}\` TO ${accountSql(a)}`),
  ]
}

/** §1b, as linhas da conta de migração (confere na (a); a conta nasceu no "vai" da mudança 5 do P7). */
export function migrationAccountGrants(production: boolean, a: Account = PRODUCTION_ACCOUNTS.migration): string[] {
  const cols = (cs: readonly string[]) => cs.map(c => `\`${c}\``).join(', ')
  return [
    `GRANT ALL PRIVILEGES ON \`auth_api\`.* TO ${accountSql(a)}`,
    ...Object.entries(CREDENTIAL_ACT_READS).map(([t, cs]) => `GRANT SELECT (${cols(cs)}) ON \`setes_central\`.\`${t}\` TO ${accountSql(a)}`),
    ...(production ? [] : [`GRANT ALL PRIVILEGES ON \`auth\\_api\\_adv%\`.* TO ${accountSql(a)}`]),
  ]
}

/** O conjunto INTEIRO da conta do serviço depois da janela, com os nomes reais (§1, §2 fora de produção, §2b, §2c, §2d (a)). */
export function serviceAccountGrants(production: boolean, a: Account = PRODUCTION_ACCOUNTS.service): string[] {
  const cols = (cs: readonly string[]) => cs.map(c => `\`${c}\``).join(', ')
  const out = [serviceHouseGrant('auth_api', a)]
  if (!production) out.push(`GRANT ALL PRIVILEGES ON \`auth\\_api\\_adv%\`.* TO ${accountSql(a)}`)
  out.push(`GRANT SELECT ON \`setes\\_%\`.* TO ${accountSql(a)}`, `GRANT SHOW VIEW ON \`setes_central\`.* TO ${accountSql(a)}`)
  for (const t of new Set([...Object.keys(CENTRAL_READS), ...Object.keys(CENTRAL_WRITES)])) {
    if (t.startsWith('vw_')) { out.push(`GRANT SELECT ON \`setes_central\`.\`${t}\` TO ${accountSql(a)}`); continue }
    const parts: string[] = []
    if (CENTRAL_READS[t]) parts.push(`SELECT (${cols(CENTRAL_READS[t])})`)
    if (CENTRAL_WRITES[t]?.insert.length) parts.push(`INSERT (${cols(CENTRAL_WRITES[t].insert)})`)
    if (CENTRAL_WRITES[t]?.update.length) parts.push(`UPDATE (${cols(CENTRAL_WRITES[t].update)})`)
    out.push(`GRANT ${parts.join(', ')} ON \`setes_central\`.\`${t}\` TO ${accountSql(a)}`)
  }
  return out
}

// ── a leitura dos GRANT (o texto da casa e o SHOW GRANTS na mesma forma) ────────────────────────────────────────────────────────

/** objeto → privilégio → colunas (ou '*', o objeto inteiro). O USAGE fica de fora. */
export type GrantMap = Map<string, Map<string, Set<string> | '*'>>

function splitTop(s: string): string[] {
  const out: string[] = []
  let depth = 0, cur = ''
  for (const ch of s) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue }
    cur += ch
  }
  if (cur.trim()) out.push(cur)
  return out
}

export function parseGrants(lines: readonly string[]): GrantMap {
  const out: GrantMap = new Map()
  for (const raw of lines) {
    const line = raw.trim().replace(/;$/, '').replace(/\s+/g, ' ')
    const m = /^GRANT (.+?) ON ((?:`[^`]+`|\*)\.(?:`[^`]+`|\*)) TO /i.exec(line)
    if (!m) continue
    const privs = out.get(m[2]) ?? new Map<string, Set<string> | '*'>()
    for (const item of splitTop(m[1])) {
      const pm = /^\s*([A-Za-z ]+?)\s*(?:\((.*)\))?\s*$/.exec(item)
      if (!pm) continue
      const name = pm[1].trim().toUpperCase() === 'ALL' ? 'ALL PRIVILEGES' : pm[1].trim().toUpperCase()
      if (name === 'USAGE') continue
      const prev = privs.get(name)
      if (!pm[2]) { privs.set(name, '*'); continue }
      if (prev === '*') continue
      const cols = prev ?? new Set<string>()
      for (const c of pm[2].split(',')) cols.add(c.trim().replace(/`/g, ''))
      privs.set(name, cols)
    }
    if (privs.size) out.set(m[2], privs)
  }
  return out
}

/** A forma comparável: uma linha por objeto, privilégios e colunas em ordem. */
export function grantSignature(g: GrantMap, only?: (object: string) => boolean): string[] {
  return [...g.entries()].filter(([o]) => !only || only(o))
    .map(([o, p]) => `${o} ${[...p.entries()].map(([n, c]) => (c === '*' ? n : `${n}(${[...c].sort().join(',')})`)).sort().join(' ')}`)
    .sort()
}

async function showGrants(conn: Pick<Connection, 'query'>, a: Account): Promise<string[]> {
  const [rows] = await conn.query(`SHOW GRANTS FOR ${accountSql(a)}`) as unknown as [Record<string, unknown>[]]
  return rows.map(r => String(Object.values(r)[0]))
}

/** O que a conta tem, comparado ao esperado, no recorte dado (sem recorte: o conjunto inteiro). Vazio = igual. */
export async function grantDifferences(conn: Pick<Connection, 'query'>, a: Account, expected: readonly string[],
  only?: (object: string) => boolean): Promise<string[]> {
  const got = grantSignature(parseGrants(await showGrants(conn, a)), only)
  const want = grantSignature(parseGrants(expected), only)
  return [...want.filter(w => !got.includes(w)).map(w => `${accountSql(a)}: falta ${w}`),
    ...got.filter(g => !want.includes(g)).map(g => `${accountSql(a)}: sobra ${g}`)]
}

/** A conta tem o privilégio no objeto (pelo `*.*`, pelo banco ou pela tabela)? */
export function hasPrivilege(g: GrantMap, priv: string, db: string, table?: string): boolean {
  const esc = db.replace(/_/g, '\\_')
  for (const object of ['*.*', `\`${db}\`.*`, `\`${esc}\`.*`, ...(table ? [`\`${db}\`.\`${table}\``] : [])]) {
    const p = g.get(object)
    if (p && (p.has('ALL PRIVILEGES') || p.get(priv) === '*')) return true
  }
  return false
}

// ── as opções e os argumentos ────────────────────────────────────────────────────────────────────────────────────────────────

const CENTRAL_RE = /^(setes_central|auth_api_adv[a-z0-9_]*)$/
const AUTH_RE = /^(auth_api|auth_api_adv[a-z0-9_]*)$/

export interface WindowActOptions {
  central: string; auth: string; dump: string; retrato: string; setesApiStopped: boolean; apply: boolean
  production: boolean; accounts: WindowAccounts
}

/** Lista FECHADA: `--central <banco> --auth <banco> --dump <arquivo> --retrato <arquivo> --confirmo-setes-api-parado [--vai]`. */
export function parseWindowActArgs(argv: readonly string[], production: boolean): WindowActOptions | { errors: string[] } {
  const errors: string[] = []
  const v: Record<string, string> = {}
  let apply = false, stopped = false
  const seen = new Set<string>()
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (seen.has(a)) { errors.push(`argumento repetido: ${a}`); continue }
    seen.add(a)
    if (['--central', '--auth', '--dump', '--retrato'].includes(a)) v[a] = argv[++i] ?? ''
    else if (a === '--vai') apply = true
    else if (a === '--confirmo-setes-api-parado') stopped = true
    else errors.push(`argumento desconhecido: ${a}`)
  }
  const central = v['--central'] ?? '', auth = v['--auth'] ?? ''
  if (!CENTRAL_RE.test(central)) errors.push('--central: setes_central, ou o central falso auth_api_adv*')
  if (!AUTH_RE.test(auth)) errors.push('--auth: auth_api, ou o banco falso auth_api_adv*')
  if (production && (central !== 'setes_central' || auth !== 'auth_api')) errors.push('em produção, só setes_central e auth_api')
  if (!v['--dump']) errors.push('--dump: o dump do banco da auth-api tirado logo antes do ato (escolha 14)')
  if (!v['--retrato']) errors.push('--retrato: o retrato dos GRANT de cada conta envolvida (escolha 14)')
  return errors.length ? { errors } : {
    central, auth, dump: v['--dump'], retrato: v['--retrato'], setesApiStopped: stopped, apply, production, accounts: PRODUCTION_ACCOUNTS,
  }
}

/** As conexões do ato: a administrativa, a da migração da CASA e a da migração da auth-api (cada uma com a sua senha, só no processo). */
export interface WindowConnections {
  admin: Pick<Connection, 'query'>
  setesMigration: Pick<Connection, 'query'>
  authMigration: Connection
}

export interface WindowActReport {
  applied: boolean
  problems: string[]          // vazio = conferido; com algo, o ato parou e o fato NÃO foi gravado
  warnings: string[]
  steps: string[]             // o que cada passo fez (ou faria, no ensaio)
  credentials: MigrationReport | null
  configurePairs: string[]    // (g): os pares (tela, CONFIGURAR) que saem
  factWritten: boolean
}

const isRealNames = (o: WindowActOptions) => o.central === 'setes_central' && o.auth === 'auth_api'

// ── (a) as pré-condições ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** O dump tem a 005 no `_migrations` do banco da casa (tirado depois da B3); o mysqldump grava `('auth-api','005',…)`. */
export function dumpHasMigration005(text: string): boolean {
  return /INSERT INTO `_migrations`[^;]*\(\s*'auth-api'\s*,\s*'005'\s*,/.test(text)
}

function fileProblems(o: WindowActOptions): string[] {
  const out: string[] = []
  const nonEmpty = (f: string) => fs.existsSync(f) && fs.statSync(f).isFile() && fs.statSync(f).size > 0
  if (!nonEmpty(o.dump)) out.push(`o dump ${o.dump} não existe ou está vazio`)
  else if (!dumpHasMigration005(fs.readFileSync(o.dump, 'utf8'))) out.push(`o dump ${o.dump} não tem a 005 no _migrations do ${o.auth} (tirado antes da B3?)`)
  if (!nonEmpty(o.retrato)) out.push(`o retrato dos GRANT ${o.retrato} não existe ou está vazio`)
  return out
}

/** Os schemas de cliente pelo recorte do runner do setes-api (D-AU57): vivo é `active = 'S'` e `deleted = 'N'`. */
async function institutions(conn: Pick<Connection, 'query'>, central: string): Promise<{ id: number; schema: string; live: boolean }[]> {
  const [rows] = await conn.query(`SELECT id, schema_name AS s, (active = 'S' AND deleted = 'N') AS live FROM \`${central}\`.tb_institution ORDER BY id`) as unknown as [any[]]
  return rows.map(r => ({ id: Number(r.id), schema: String(r.s ?? ''), live: Number(r.live) === 1 }))
}

async function existingSchemas(conn: Pick<Connection, 'query'>, names: string[]): Promise<Set<string>> {
  if (!names.length) return new Set()
  const [rows] = await conn.query('SELECT SCHEMA_NAME AS s FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN (?)', [names]) as unknown as [any[]]
  return new Set(rows.map(r => String(r.s)))
}

async function missingFreezeTriggers(conn: Pick<Connection, 'query'>, schema: string): Promise<string[]> {
  // pelo EVENT_OBJECT_SCHEMA (no MariaDB 10.4 o TRIGGER_SCHEMA varre todos os bancos — `cutover-probe.ts`)
  const [rows] = await conn.query('SELECT TRIGGER_NAME AS t FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA = ? AND TRIGGER_NAME IN (?)',
    [schema, TENANT_FREEZE_TRIGGERS]) as unknown as [any[]]
  const have = new Set(rows.map(r => String(r.t)))
  return TENANT_FREEZE_TRIGGERS.filter(t => !have.has(t))
}

export async function windowPreconditions(c: WindowConnections, o: WindowActOptions): Promise<{ problems: string[]; warnings: string[] }> {
  const problems = fileProblems(o), warnings: string[] = []
  const A = o.accounts
  if (!o.setesApiStopped) problems.push('falta --confirmo-setes-api-parado: o ato só corre com o setes-api parado')
  // as contas existem
  const users = [A.setesApi, A.setesMigration, A.setesSync, A.migration]
  // `mysql.user` devolve as colunas `User` e `Host` (maiúsculas): os apelidos fixam a forma
  const [rows] = await c.admin.query('SELECT User AS user, Host AS host FROM mysql.user WHERE User IN (?)', [users.map(u => u.user)]) as unknown as [any[]]
  for (const u of users) if (!rows.some(r => r.user === u.user && r.host === u.host)) problems.push(`a conta ${accountSql(u)} não existe`)
  // a migração da casa: TRIGGER no central (a (d)) e UPDATE no registro (a (g))
  if (rows.some(r => r.user === A.setesMigration.user && r.host === A.setesMigration.host)) {
    const g = parseGrants(await showGrants(c.admin, A.setesMigration))
    if (!hasPrivilege(g, 'TRIGGER', o.central)) problems.push(`${accountSql(A.setesMigration)} sem TRIGGER no ${o.central} (os gatilhos do central)`)
    if (!hasPrivilege(g, 'UPDATE', o.central, 'tb_interface_has_privilege')) problems.push(`${accountSql(A.setesMigration)} sem UPDATE no registro do ${o.central}`)
  }
  // a migração da auth-api: as linhas do §1b
  if (rows.some(r => r.user === A.migration.user && r.host === A.migration.host)) {
    const g = grantSignature(parseGrants(await showGrants(c.admin, A.migration)))
    for (const w of grantSignature(parseGrants(migrationAccountGrants(o.production, A.migration)))) {
      if (!g.includes(w)) problems.push(`${accountSql(A.migration)}: falta ${w} (ops/grants.sql §1b)`)
    }
  }
  // a conta-dona travada; nenhuma linha local nem anônima da conta do serviço
  const owner = await c.admin.query(`SHOW CREATE USER ${accountSql(A.owner)}`).then(([r]) => String(Object.values((r as any[])[0])[0]), () => '')
  if (!owner) problems.push(`a conta-dona ${accountSql(A.owner)} não existe`)
  else if (!/\bACCOUNT LOCK\b/.test(owner)) problems.push(`a conta-dona ${accountSql(A.owner)} não está travada (ACCOUNT LOCK)`)
  const [shadow] = await c.admin.query("SELECT User AS user, Host AS host FROM mysql.user WHERE (User = ? AND Host <> ?) OR User = ''",
    [A.service.user, A.service.host]) as unknown as [any[]]
  for (const s of shadow) problems.push(`linha ${s.user === '' ? 'anônima' : 'local'} '${s.user}'@'${s.host}' sombreia ${accountSql(A.service)} (ops/grants.sql §4)`)
  // os seis gatilhos da 091 em todo cliente vivo (D-AU57); os inativos sem eles são aviso
  const inst = await institutions(c.admin, o.central)
  const exists = await existingSchemas(c.admin, inst.map(i => i.schema).filter(Boolean))
  for (const i of inst) {
    if (!exists.has(i.schema)) { if (i.live) problems.push(`estabelecimento ${i.id}: o schema ${i.schema || '(vazio)'} não existe`); continue }
    const missing = await missingFreezeTriggers(c.admin, i.schema)
    if (!missing.length) continue
    if (i.live) problems.push(`${i.schema}: sem ${missing.join(', ')} (a 091 do setes-api)`)
    else warnings.push(`${i.schema} (inativo): sem ${missing.length} gatilho(s) da 091 — fora do recorte do runner (D-AU57)`)
  }
  // o fato ainda NULL
  const [fact] = await c.admin.query(`SELECT cutover_at AS f FROM \`${o.auth}\`.tb_access_write_cutover WHERE id = 1`) as unknown as [any[]]
  if (!fact.length) problems.push(`${o.auth}.tb_access_write_cutover sem a linha id = 1`)
  else if (fact[0].f !== null) problems.push(`o fato da janela já foi gravado (${String(fact[0].f)}): o ato já correu`)
  return { problems, warnings }
}

// ── (g) os pares derivados ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Os pares (tela, CONFIGURAR) vivos que a D-AU29 deriva (tela com config ou campo vivo) e a declaração não exige (D-AU39). */
export async function derivedConfigurePairs(conn: Pick<Connection, 'query'>, central: string): Promise<{ interfaceId: number; key: string }[]> {
  const decl = loadRegistryDeclaration()
  const facts = await readCatalogFacts(conn, `\`${central}\``)
  const keys = new Set(registryCatalogProblems(facts, decl.consumed, decl.reserved).configureDerived)
  const [rows] = await conn.query(`SELECT ihp.tb_interface_id AS id, i.i18n_key AS k FROM \`${central}\`.tb_interface_has_privilege ihp
      JOIN \`${central}\`.tb_interface i ON i.id = ihp.tb_interface_id AND i.deleted = 'N'
     WHERE ihp.tb_privilege_id = ? AND ihp.active = 'S' AND ihp.deleted = 'N' ORDER BY ihp.tb_interface_id`, [CONFIGURE_ID]) as unknown as [any[]]
  return rows.filter(r => r.k != null && keys.has(canonicalKey(String(r.k)))).map(r => ({ interfaceId: Number(r.id), key: String(r.k) }))
}

// ── (h) as estruturais ───────────────────────────────────────────────────────────────────────────────────────────────────────

export async function structuralProblems(conn: Pick<Connection, 'query'>, central: string, policy: TenantSchemaPolicy): Promise<string[]> {
  const out: string[] = []
  const live = (await institutions(conn, central)).filter(i => i.live)
  for (const i of live) {
    if (!isTenantSchema(i.schema, policy)) { out.push(`estabelecimento ${i.id}: o nome ${JSON.stringify(i.schema)} não passa na regra das procedures`); continue }
    const [t] = await conn.query('SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (?)',
      [i.schema, TENANT_WRITE_TABLES]) as unknown as [any[]]
    const have = new Set(t.map(r => String(r.t)))
    const missing = TENANT_WRITE_TABLES.filter(x => !have.has(x))
    if (missing.length) out.push(`${i.schema}: sem ${missing.join(', ')}`)
  }
  return out
}

// ── o ato ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** As conferências de GRANT do ato (a (b) depois de aplicar e a (h)). Com os nomes reais, o conjunto INTEIRO da conta do serviço. */
async function grantProblems(c: WindowConnections, o: WindowActOptions): Promise<string[]> {
  const A = o.accounts
  const out: string[] = []
  const houseOnly = (obj: string) => obj === `\`${o.auth}\`.*`
  out.push(...await grantDifferences(c.admin, A.service, isRealNames(o) ? serviceAccountGrants(o.production, A.service) : [serviceHouseGrant(o.auth, A.service)],
    isRealNames(o) ? undefined : houseOnly))
  const ownerObjects = (obj: string) => obj === `\`${o.auth}\`.*` || obj === `\`${o.auth}\`.\`tb_access_write_cutover\``
  out.push(...await grantDifferences(c.admin, A.owner, ownerWindowGrants(o.auth, A.owner), ownerObjects))
  if (managesViewDefiner(o)) out.push(...await grantDifferences(c.admin, A.viewDefiner, viewDefinerStatements(o.central, o.auth, A.viewDefiner).filter(s => s.startsWith('GRANT'))))
  return out
}

/** O §2e só se aplica à dona travada de verdade; nos gêmeos a administrativa faz o papel (a suíte não lhe dá GRANT). */
const managesViewDefiner = (o: WindowActOptions) =>
  o.accounts.viewDefiner.user === PRODUCTION_ACCOUNTS.viewDefiner.user && o.accounts.viewDefiner.host === PRODUCTION_ACCOUNTS.viewDefiner.host

/** As instruções da (b), na ordem. O REVOKE só se a conta do serviço tem linha no banco da casa (no 2º ensaio ela pode não ter). */
export async function windowGrantStatements(admin: Pick<Connection, 'query'>, o: WindowActOptions): Promise<string[]> {
  const A = o.accounts
  const house = grantSignature(parseGrants(await showGrants(admin, A.service)), obj => obj === `\`${o.auth}\`.*`)
  const target = grantSignature(parseGrants([serviceHouseGrant(o.auth, A.service)]))
  const service = house.join() === target.join() ? [] : [...(house.length ? [serviceHouseRevoke(o.auth, A.service)] : []), serviceHouseGrant(o.auth, A.service)]
  return [...service, ...ownerWindowGrants(o.auth, A.owner), ...(managesViewDefiner(o) ? viewDefinerStatements(o.central, o.auth, A.viewDefiner) : [])]
}

export async function runWindowAct(c: WindowConnections, o: WindowActOptions): Promise<WindowActReport> {
  const A = o.accounts
  const r: WindowActReport = { applied: o.apply, problems: [], warnings: [], steps: [], credentials: null, configurePairs: [], factWritten: false }
  const stop = (step: string, problems: string[]): boolean => {
    if (!problems.length) return false
    r.problems.push(...problems.map(p => `${step}: ${p}`))
    return true
  }
  // (a)
  const pre = await windowPreconditions(c, o)
  r.warnings.push(...pre.warnings)
  if (stop('(a)', pre.problems)) return r
  r.steps.push('(a) pré-condições conferidas')
  // (b)
  const grants = await windowGrantStatements(c.admin, o)
  if (o.apply) for (const s of grants) await c.admin.query(s)
  r.steps.push(`(b) ${o.apply ? 'aplicado' : 'aplicaria'}: ${grants.length} instrução(ões) de GRANT (§1, §2d (d)${managesViewDefiner(o) ? ', §2e' : ''})`)
  if (o.apply && stop('(b)', await grantProblems(c, o))) return r
  // (c)
  const tw = { house: o.auth, definer: `${A.owner.user}@${A.owner.host}`, allowDisposable: o.auth.startsWith('auth_api_adv') }
  if (o.apply) { await installTenantWriters(c.admin, tw); if (stop('(c)', await verifyTenantWriters(c.admin, tw))) return r }
  r.steps.push(`(c) ${o.apply ? 'instaladas e conferidas' : 'instalaria'}: as procedures com DEFINER ${tw.definer}`)
  // (d)
  // a lista positiva do central: a conta do SERVIÇO (não o banco) e a migração da casa; a do sync só no vínculo `kind = 'SYNC'`
  const fz = { central: o.central, auth: A.service.user, migration: A.setesMigration.user, sync: A.setesSync.user, apply: o.apply }
  if (o.apply) { await installAccessFreeze(c.setesMigration, fz); if (stop('(d)', await verifyAccessFreeze(c.setesMigration, fz))) return r }
  r.steps.push(`(d) ${o.apply ? 'instalados e conferidos' : 'instalaria'}: os gatilhos do ${o.central} (migração ${A.setesMigration.user}, sync ${A.setesSync.user})`)
  // (e)
  const vw = { stage: 'window' as const, central: o.central, auth: o.auth, definer: accountSql(A.viewDefiner), apply: o.apply }
  if (stop('(e)', await missingPrerequisites(c.admin, vw))) return r
  if (o.apply) {
    await installAccessViews(c.admin, vw)
    const problems = await verifyAccessViews(c.admin, vw)
    for (const v of STAGE_VIEWS.window) {
      await c.admin.query(`SELECT 1 FROM \`${o.central}\`.\`${v}\` LIMIT 1`).catch(e => { problems.push(`${v}: a leitura falhou (${e?.code ?? e?.message})`) })
    }
    const [defs] = await c.admin.query('SELECT TABLE_NAME AS v, DEFINER AS d FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (?)',
      [o.central, STAGE_VIEWS.window]) as unknown as [any[]]
    for (const d of defs) if (String(d.d) !== `${A.viewDefiner.user}@${A.viewDefiner.host}`) problems.push(`${d.v}: DEFINER ${d.d}`)
    if (stop('(e)', problems)) return r
  }
  r.steps.push(`(e) ${o.apply ? 'criadas e conferidas' : 'criaria'}: ${STAGE_VIEWS.window.join(', ')} com DEFINER ${accountSql(A.viewDefiner)}`)
  // (f) — na produção o SELECT do ato no central não é dado pela D-AU50 (2), que o limita a fora da produção: a P-37 (aberta) trava o
  // `DEPLOY.E1.P2`; o ato aponta para ela
  if (o.production) r.warnings.push('(f) a P-37 está aberta: o SELECT do ato da credencial no setes_central em produção (D-AU50 (2)) trava o DEPLOY.E1.P2')
  r.credentials = await migrateCredentials(c.authMigration, { sourceDb: o.central, targetDb: o.auth, commit: o.apply })
  r.steps.push(`(f) ato da credencial ${o.apply ? 'gravado' : 'ensaiado'}: ${JSON.stringify(r.credentials.credentials)}`)
  // (g)
  const pairs = await derivedConfigurePairs(c.setesMigration, o.central)
  r.configurePairs = pairs.map(p => `${p.key} × CONFIGURAR`)
  if (o.apply && pairs.length) {
    await c.setesMigration.query(`UPDATE \`${o.central}\`.tb_interface_has_privilege SET deleted = 'S', updated_at = UTC_TIMESTAMP()
      WHERE tb_privilege_id = ? AND deleted = 'N' AND tb_interface_id IN (?)`, [CONFIGURE_ID, pairs.map(p => p.interfaceId)])
  }
  r.steps.push(`(g) ${o.apply ? 'saíram' : 'sairiam'} ${pairs.length} par(es) (tela, CONFIGURAR) derivado(s) (D-AU29)`)
  // (h)
  const h = [...(o.apply ? await grantProblems(c, o) : []), ...await structuralProblems(c.admin, o.central, { production: o.production })]
  if (stop('(h)', h)) return r
  r.steps.push('(h) GRANT e estruturais conferidos')
  // (i)
  if (o.apply) {
    await c.authMigration.query(`UPDATE \`${o.auth}\`.tb_access_write_cutover SET cutover_at = UTC_TIMESTAMP() WHERE id = 1`)
    r.factWritten = true
  }
  r.steps.push(`(i) ${o.apply ? 'o FATO gravado' : 'gravaria o fato'} pela ${accountSql(A.migration)}`)
  return r
}
