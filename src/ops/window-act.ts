// O ATO DA JANELA da A2 (auth-api:AUTH.E2.P7.T10; D-AU32, D-AU35, D-AU50, D-AU52, D-AU57, D-AU59, D-AU60; ficha
// `ficha-auth-e2-p7-gates-passeio-publicacao.md` §6 item 7) — o núcleo de `scripts/window-act.ts` e da suíte ao vivo. ENSAIO por padrão:
// confere as pré-condições, mostra o que faria e roda o ato da credencial sem gravar; com `apply` aplica, NESTA ORDEM, e para no primeiro
// problema:
//   (a) as pré-condições, só lendo: os bancos formam par (os dois reais, ou o gêmeo e o central dele) e, com os nomes reais, as contas
//       são as da produção; fora da produção (a P-37); o dump (o central, a casa com a 005 e os vivos; terminado) e o retrato dos GRANT;
//       quem cada conexão É (`CURRENT_USER()`) e a administrativa com ALL e GRANT OPTION no `*.*`; as contas, sem linha a mais em outro
//       host nem anônima; os conjuntos de GRANT que a (b) não muda (a conta de migração inteira, a do serviço fora do banco da casa, a
//       `setes_api` e a do sync sem DDL no central nem nos clientes) e a sobra que a (b) não tiraria (a conta-dona, a dona das views); o
//       setes-api e a auth-api sem sessão aberta nem porta no ar (D-AU59); os seis gatilhos da 091 em todo cliente vivo, pelo nome,
//       tabela, BEFORE, evento e corpo (D-AU60); as estruturais de cada estabelecimento vivo; o catálogo sem chave repetida; o total de
//       pares da (g) igual ao do ensaio (`expectedPairs`); o fato ainda NULL — RECUSA se faltar uma;
//   (b) admin: o §1 (REVOKE + GRANT da conta do serviço), o §2d(d) (a conta-dona no banco da casa) e o §2e (a dona travada das views),
//       cada um conferido por SHOW GRANTS contra as constantes deste arquivo (o mesmo texto do `ops/grants.sql`, pela cerca);
//   (c) admin: as procedures da D-AU26 com a conta-dona de DEFINER, conferidas;
//   (d) migração da casa: os gatilhos de lista positiva do central (`ops/access-freeze-central.sql`), conferidos;
//   (e) a conta de migração da auth-api: o ato da credencial refeito (`migrateCredentials`) — ANTES das views (D-AU59);
//   (f) admin: as views do central (etapa `window`) com a dona travada de DEFINER, conferidas, lidas uma vez cada (as colunas do contrato) e
//       o DEFINER conferido;
//   (g) migração da casa: os pares (tela, CONFIGURAR) que a D-AU29 deriva e a declaração não exige saem do registro (`deleted = 'S'`) —
//       o total tem de ser o do ensaio (`expectedPairs`);
//   (h) admin, só lendo: as conferências de GRANT, nenhum par derivado vivo e, de novo, nenhuma sessão do serviço nem do setes-api;
//   (i) o FATO, por último, pela conta de migração da auth-api, só se (b)–(h) conferem.
// Uma exceção em qualquer passo vira problema com o passo e os passos já feitos (gates S1/A4): o relatório sempre volta. Parado no
// `--vai` depois de gravar algo, o relatório diz onde parou e se o passo em curso já gravava; depois da (e) (a credencial copiada), a 3004
// e a 3000 seguem PARADAS até a re-execução gravar o fato ou até a volta pelo dump (D-AU59; re-gates R-A1 e R-S1).
// Na suíte ao vivo os mesmos passos rodam em gêmeos descartáveis (`auth_api_adv*`), com as contas trocadas (WindowAccounts).
import fs from 'fs'
import { StringDecoder } from 'string_decoder'
import type { Connection } from 'mysql2/promise'
import { CENTRAL_READS, CENTRAL_WRITES } from '../login/central-readiness'
import { CREDENTIAL_ACT_READS, migrateCredentials, type MigrationReport } from '../migration/credentials'
import { installTenantWriters, verifyTenantWriters } from './tenant-writers'
import { installAccessFreeze, verifyAccessFreeze } from './access-freeze'
import { installAccessViews, verifyAccessViews, missingPrerequisites, STAGE_VIEWS } from './access-views'
import { VIEW_COLUMNS } from '../access-views/views'
import { readCatalogFacts, registryCatalogProblems, problemCount } from '../registry/registry-catalog'
import { loadRegistryDeclaration } from '../registry/declaration'
import { canonicalKey, PRIVILEGE_ID } from '../registry/registry-guard'
import { isTenantSchema, type TenantSchemaPolicy } from '../db/tenant-schema'
import { MIGRATION_ACCOUNT } from '../db/migration-account'
import { normalizeTriggerBody } from '../access-write/cutover-probe'

// ── os gatilhos da 091 nos clientes ─────────────────────────────────────────────────────────────────────────────────────────

/** As duas tabelas de cada cliente que as procedures escrevem (a conferência das estruturais e os gatilhos da 091). */
export const TENANT_WRITE_TABLES: readonly string[] = Object.freeze(['tb_institution_has_interface', 'tb_user_has_privilege'])

const FREEZE_EVENT: Readonly<Record<string, 'INSERT' | 'UPDATE' | 'DELETE'>> = Object.freeze({ bi: 'INSERT', bu: 'UPDATE', bd: 'DELETE' })

/** Os seis gatilhos de congelamento que a migration 091 do setes-api cria em cada schema de cliente: nome, tabela e evento (BEFORE). */
export const TENANT_FREEZE_SPECS: readonly Readonly<{ name: string; table: string; event: 'INSERT' | 'UPDATE' | 'DELETE' }>[] = Object.freeze(
  TENANT_WRITE_TABLES.flatMap(t => ['bi', 'bu', 'bd'].map(e => Object.freeze({ name: `tg_auth_a2_${t}_${e}`, table: t, event: FREEZE_EVENT[e] }))))
export const TENANT_FREEZE_TRIGGERS: readonly string[] = Object.freeze(TENANT_FREEZE_SPECS.map(s => s.name))

/** O CORPO dos seis (D-AU60; PADROES §11 regra 15), normalizado (`normalizeTriggerBody`); a lista positiva é a dos nomes REAIS. Cerca
 *  `src/fence/window-act-triggers.fence.test.ts`: o corpo de cada CREATE da 091 da irmã. */
export const TENANT_FREEZE_BODY: string = normalizeTriggerBody(
  "BEGIN IF CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN ('auth_api', 'setes_migration') THEN "
  + "SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AUTH_A2_ACCESS_FROZEN'; END IF; END")

/** O id do CONFIGURAR (o par que a D-AU29 deriva) — o do vocabulário, não uma cópia. */
const CONFIGURE_ID = PRIVILEGE_ID.CONFIGURAR

// ── as contas ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Account { user: string; host: string }
const ACCOUNT_RE = /^[a-z_][a-z0-9_]{0,31}$/
const HOST_RE = /^[a-z0-9_.%-]{1,60}$/
/** A conta na forma do SQL — só nomes da forma da casa (nada se interpola cru; gate A15). */
export function accountSql(a: Account): string {
  if (!ACCOUNT_RE.test(a.user) || !HOST_RE.test(a.host)) throw new Error(`conta fora da forma: ${JSON.stringify(a)}`)
  return `'${a.user}'@'${a.host}'`
}
const userHost = (a: Account): string => `${a.user}@${a.host}`

/** As contas do ato. Na janela, as da produção; nos gêmeos da suíte, trocadas (a administrativa faz a migração da casa e a dona das views). */
export interface WindowAccounts {
  service: Account        // a conta do SERVIÇO (§1)
  migration: Account      // a de MIGRAÇÃO da auth-api (§1b): o ato da credencial e o fato
  owner: Account          // a CONTA-DONA das procedures (§2d)
  viewDefiner: Account    // a DONA das views do central (§2e)
  setesApi: Account       // a conta do setes-api (existe, sem DDL no central nem nos clientes, sem sessão aberta)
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

/** §1b, o conjunto INTEIRO da conta de migração (a (a) o compara). O SELECT do central só FORA da produção (D-AU50 (2); a P-37 decide a
 *  produção) — como as cópias da suíte. */
export function migrationAccountGrants(production: boolean, a: Account = PRODUCTION_ACCOUNTS.migration): string[] {
  const cols = (cs: readonly string[]) => cs.map(c => `\`${c}\``).join(', ')
  return [
    `GRANT ALL PRIVILEGES ON \`auth_api\`.* TO ${accountSql(a)}`,
    ...(production ? [] : Object.entries(CREDENTIAL_ACT_READS).map(([t, cs]) => `GRANT SELECT (${cols(cs)}) ON \`setes_central\`.\`${t}\` TO ${accountSql(a)}`)),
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

/** A leitura ESTRITA (gate A2): a linha sem a forma `GRANT <privilégios> ON <banco>.<objeto> TO …` (papel, PROXY, rotina, SET DEFAULT
 *  ROLE) vai para `unknown`; o WITH GRANT OPTION de qualquer linha (inclusive a do USAGE, onde o MariaDB mostra o global) vai para
 *  `grantOption`, com o objeto. Quem compara conjuntos acusa os dois. */
export interface GrantLines { map: GrantMap; unknown: string[]; grantOption: string[] }

const redact = (l: string): string => l.replace(/IDENTIFIED BY PASSWORD '[^']*'/gi, "IDENTIFIED BY PASSWORD '<hash>'")

/** Separa os privilégios pela vírgula de fora dos parênteses e de fora das crases (um nome de coluna com parêntese não esconde o
 *  privilégio seguinte — re-gate R-A9). */
function splitTop(s: string): string[] {
  const out: string[] = []
  let depth = 0, cur = '', quoted = false
  for (const ch of s) {
    if (ch === '`') quoted = !quoted
    else if (!quoted && ch === '(') depth++
    else if (!quoted && ch === ')') depth--
    else if (!quoted && ch === ',' && depth === 0) { out.push(cur); cur = ''; continue }
    cur += ch
  }
  if (cur.trim()) out.push(cur)
  return out
}

export function readGrantLines(lines: readonly string[]): GrantLines {
  const map: GrantMap = new Map(), unknown: string[] = [], grantOption: string[] = []
  for (const raw of lines) {
    const line = raw.trim().replace(/;$/, '').replace(/\s+/g, ' ')
    if (!line) continue
    const m = /^GRANT (.+?) ON ((?:`[^`]+`|\*)\.(?:`[^`]+`|\*)) TO (.+)$/i.exec(line)
    if (!m) { unknown.push(redact(line)); continue }
    const items: [string, string | undefined][] = []
    let ok = true
    for (const item of splitTop(m[1])) {
      const pm = /^\s*([A-Za-z ]+?)\s*(?:\((.*)\))?\s*$/.exec(item)
      if (!pm) { ok = false; break }
      items.push([pm[1].trim().toUpperCase() === 'ALL' ? 'ALL PRIVILEGES' : pm[1].trim().toUpperCase(), pm[2]])
    }
    if (!ok) { unknown.push(redact(line)); continue }
    if (/\bWITH\b.*\bGRANT OPTION\b/i.test(m[3])) grantOption.push(m[2])
    const privs = map.get(m[2]) ?? new Map<string, Set<string> | '*'>()
    for (const [name, cols] of items) {
      if (name === 'USAGE') continue
      const prev = privs.get(name)
      if (cols === undefined) { privs.set(name, '*'); continue }
      if (prev === '*') continue
      const set = prev ?? new Set<string>()
      for (const c of cols.split(',')) set.add(c.trim().replace(/`/g, ''))
      privs.set(name, set)
    }
    if (privs.size) map.set(m[2], privs)
  }
  return { map, unknown, grantOption }
}

export const parseGrants = (lines: readonly string[]): GrantMap => readGrantLines(lines).map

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

/** O que a conta tem, comparado ao esperado, no recorte dado (sem recorte: o conjunto inteiro). A linha que a leitura não reconhece e o
 *  GRANT OPTION são acusados sempre, em qualquer recorte (não se sabe a que objeto alcançam). Vazio = igual. */
export async function grantDifferences(conn: Pick<Connection, 'query'>, a: Account, expected: readonly string[],
  only?: (object: string) => boolean): Promise<string[]> {
  const got = readGrantLines(await showGrants(conn, a))
  const gotSig = grantSignature(got.map, only)
  const want = grantSignature(parseGrants(expected), only)
  return [
    ...got.unknown.map(l => `${accountSql(a)}: linha que a leitura não reconhece (papel, PROXY ou rotina?) — ${l}`),
    ...got.grantOption.map(o => `${accountSql(a)}: WITH GRANT OPTION em ${o}`),
    ...want.filter(w => !gotSig.includes(w)).map(w => `${accountSql(a)}: falta ${w}`),
    ...gotSig.filter(g => !want.includes(g)).map(g => `${accountSql(a)}: sobra ${g}`),
  ]
}

const escRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** O padrão de banco de um GRANT casa o banco? (`%` e `_` são curingas; `\_` e `\%`, literais — a forma do SHOW GRANTS.) */
export function dbPatternMatches(pattern: string, db: string): boolean {
  let re = ''
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]
    if (ch === '\\' && i + 1 < pattern.length) { re += escRe(pattern[++i]); continue }
    re += ch === '%' ? '.*' : ch === '_' ? '.' : escRe(ch)
  }
  return new RegExp(`^${re}$`).test(db)
}

const unescapeDb = (pattern: string): string => pattern.replace(/\\(.)/g, '$1')

/** Os privilégios de OBJETO INTEIRO que alcançam o banco: pelo `*.*`, pelas linhas de BANCO que o casam e, com `table`, pela tabela
 *  (`'*'` = qualquer tabela do banco). Os de coluna não contam. As linhas de banco NÃO SOMAM (PADROES §11 regra 18 (b); re-gates R-A6 e
 *  S10): vale a mais específica, e a do nome exato esconde as curingas. Sem a do nome exato e com mais de uma curinga, `how` decide:
 *  `'any'` (pode ter — a união, para o que se proíbe) ou `'sure'` (tem com certeza — a interseção, para o que se exige). */
export function privilegesOn(g: GrantMap, db: string, table?: string, how: 'any' | 'sure' = 'any'): Set<string> {
  const out = new Set<string>()
  const dbLines: { exact: boolean; privs: Set<string> }[] = []
  for (const [obj, privs] of g) {
    const whole = new Set([...privs].filter(([, c]) => c === '*').map(([n]) => n))
    if (obj === '*.*') { whole.forEach(p => out.add(p)); continue }
    const m = /^`([^`]+)`\.(?:\*|`([^`]+)`)$/.exec(obj)
    if (!m) continue
    if (m[2] === undefined) { if (dbPatternMatches(m[1], db)) dbLines.push({ exact: unescapeDb(m[1]) === db, privs: whole }) }
    else if (table && m[1] === db && (table === '*' || m[2] === table)) whole.forEach(p => out.add(p))
  }
  const exact = dbLines.filter(l => l.exact)
  const use = (exact.length ? exact : dbLines).map(l => l.privs)
  if (use.length) {
    const merged = how === 'any' || exact.length ? use.flatMap(p => [...p]) : [...use[0]].filter(p => use.every(x => x.has(p)))
    merged.forEach(p => out.add(p))
  }
  return out
}

/** A conta tem COM CERTEZA o privilégio no objeto (pelo `*.*`, pela linha de banco que vale, ou pela tabela)? */
export function hasPrivilege(g: GrantMap, priv: string, db: string, table?: string): boolean {
  const p = privilegesOn(g, db, table, 'sure')
  return p.has('ALL PRIVILEGES') || p.has(priv)
}

/** O que o `.env` ao lado do script NÃO pode trazer: as contas de administração passam só ao processo (D-AU52 (1)); e a
 *  `AUTH_LIVE_ADMIN_*`, a administrativa da suíte ao vivo, não mora no `.env` da pasta principal, que a 3004 carrega (gate A7; a B3 a
 *  tira de lá). */
export const ENV_FILE_FORBIDDEN: readonly string[] = Object.freeze([
  'AUTH_ADMIN_USER', 'AUTH_ADMIN_PASSWORD', 'SETES_MIGRATION_USER', 'SETES_MIGRATION_PASSWORD', 'AUTH_LIVE_ADMIN_USER', 'AUTH_LIVE_ADMIN_PASSWORD',
])
export function envFileProblem(keys: readonly string[]): string | null {
  const bad = ENV_FILE_FORBIDDEN.filter(k => keys.includes(k))
  return bad.length ? `o .env da auth-api traz ${bad.join(', ')}: as contas de administração passam só ao processo (D-AU52) — tire-as do arquivo` : null
}

// ── as opções e os argumentos ────────────────────────────────────────────────────────────────────────────────────────────────

export interface WindowActOptions {
  central: string; auth: string; dump: string; retrato: string; setesApiStopped: boolean; apply: boolean
  production: boolean; accounts: WindowAccounts
  /** O total de pares (tela, CONFIGURAR) que o ensaio listou; com `--vai`, obrigatório — outro total na (a) (ou na hora da (g)) para o ato. */
  expectedPairs: number | null
  /** As portas dos serviços que responderam na sondagem do script (3000, 3004): no ensaio, aviso; no `--vai`, recusa (D-AU59; R-S3). */
  listeningPorts?: readonly number[]
}

/** Lista FECHADA, SÓ os nomes reais (os gêmeos correm pela suíte, com as contas dela — gates A1 e S4):
 *  `--central setes_central --auth auth_api --dump <arquivo> --retrato <arquivo> --confirmo-setes-api-parado [--vai --pares <n>]`. */
export function parseWindowActArgs(argv: readonly string[], production: boolean): WindowActOptions | { errors: string[] } {
  const errors: string[] = []
  const v: Record<string, string> = {}
  let apply = false, stopped = false
  const seen = new Set<string>()
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (seen.has(a)) { errors.push(`argumento repetido: ${a}`); continue }
    seen.add(a)
    if (['--central', '--auth', '--dump', '--retrato', '--pares'].includes(a)) v[a] = argv[++i] ?? ''
    else if (a === '--vai') apply = true
    else if (a === '--confirmo-setes-api-parado') stopped = true
    else errors.push(`argumento desconhecido: ${a}`)
  }
  if (v['--central'] !== 'setes_central') errors.push('--central: só setes_central (os gêmeos correm pela suíte ao vivo, não por este script)')
  if (v['--auth'] !== 'auth_api') errors.push('--auth: só auth_api (os gêmeos correm pela suíte ao vivo, não por este script)')
  if (!v['--dump']) errors.push('--dump: o dump tirado logo antes do ato (escolha 14; B1)')
  if (!v['--retrato']) errors.push('--retrato: o retrato dos GRANT de cada conta envolvida (escolha 14; B1)')
  let expectedPairs: number | null = null
  if ('--pares' in v) {
    if (/^\d{1,4}$/.test(v['--pares'])) expectedPairs = Number(v['--pares'])
    else errors.push('--pares: um número inteiro (o total de pares que o ensaio listou)')
  } else if (apply) errors.push('--vai pede --pares <n>: o total de pares (tela, CONFIGURAR) que o ensaio listou (no dev, 40)')
  return errors.length ? { errors } : {
    central: v['--central'], auth: v['--auth'], dump: v['--dump'], retrato: v['--retrato'], setesApiStopped: stopped, apply, production,
    accounts: PRODUCTION_ACCOUNTS, expectedPairs,
  }
}

/** Os bancos formam par? Os dois reais, ou o gêmeo e o central DELE (`<auth>_central`, a forma de `createAccessDb`) — gate A1. */
export function namePairProblem(central: string, auth: string): string | null {
  if (central === 'setes_central' && auth === 'auth_api') return null
  if (/^auth_api_adv[a-z0-9_]*$/.test(auth) && central === `${auth}_central`) return null
  return `os bancos não formam par: ${central} × ${auth} (os dois reais, ou o gêmeo e o central dele, ${auth}_central)`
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
  steps: string[]             // o que cada passo fez (ou faria, no ensaio) — os já feitos, quando para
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

export interface DumpFacts { databases: Set<string>; has005: boolean; completed: boolean; completedAt: string | null }

/** O dump lido EM FLUXO e LINHA A LINHA (o da produção passa do limite de string do V8): os `CREATE DATABASE` do `--databases` (no
 *  começo da linha), a 005 no `_migrations` DO BANCO DA CASA (depois do `USE` dele) e o fim (`-- Dump completed on <data>`) — gates A13 e
 *  S9, re-gate R-A11. A data volta no relatório, para quem roda conferir que o dump é de logo antes do ato (escolha 14). */
export function scanDump(file: string, auth: string, chunk = 1 << 20): DumpFacts {
  const fd = fs.openSync(file, 'r')
  const dec = new StringDecoder('utf8')
  const buf = Buffer.alloc(chunk)
  const databases = new Set<string>()
  let has005 = false, completed = false, completedAt: string | null = null, current = '', carry = ''
  const line = (l: string): void => {
    let m = /^CREATE DATABASE (?:\/\*!\d+ IF NOT EXISTS\*\/ )?`([^`]+)`/.exec(l)
    if (m) { databases.add(m[1]); return }
    m = /^USE `([^`]+)`;/.exec(l)
    if (m) { current = m[1]; return }
    if (!has005 && current === auth && l.startsWith('INSERT INTO `_migrations`') && dumpHasMigration005(l)) { has005 = true; return }
    m = /^-- Dump completed on (.+)$/.exec(l)
    if (m) { completed = true; completedAt = m[1].trim() }
  }
  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null)
      const parts = (carry + (n ? dec.write(buf.subarray(0, n)) : dec.end())).split('\n')
      carry = n ? parts.pop() ?? '' : ''
      for (const p of parts) line(p.replace(/\r$/, ''))
      if (!n) break
    }
  } finally {
    fs.closeSync(fd)
  }
  return { databases, has005, completed, completedAt }
}

/** O texto do retrato: UTF-8 (com ou sem BOM) ou UTF-16 (o `>` do PowerShell 5.1 grava assim — re-gate R-S8). */
export function readRetrato(file: string): string {
  const b = fs.readFileSync(file)
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le')
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return b.subarray(3).toString('utf8')
  return b.toString('utf8')
}

/** As contas cujo SHOW GRANTS o retrato da B1 traz. */
const retratoAccounts = (A: WindowAccounts): Account[] => [A.service, A.migration, A.owner, A.setesApi, A.setesMigration, A.setesSync]

function fileProblems(o: WindowActOptions, liveSchemas: readonly string[]): { problems: string[]; dumpAt: string | null } {
  const out: string[] = []
  let dumpAt: string | null = null
  const nonEmpty = (f: string) => fs.existsSync(f) && fs.statSync(f).isFile() && fs.statSync(f).size > 0
  if (!nonEmpty(o.dump)) out.push(`o dump ${o.dump} não existe ou está vazio`)
  else {
    const d = scanDump(o.dump, o.auth)
    dumpAt = d.completedAt
    if (!d.has005) out.push(`o dump ${o.dump} não tem a 005 no _migrations do ${o.auth} (tirado antes da B3?)`)
    const missing = [o.auth, o.central, ...liveSchemas].filter(s => !d.databases.has(s))
    if (missing.length) out.push(`o dump ${o.dump} não traz ${missing.join(', ')} (B1: --databases com o central, a casa e os schemas vivos)`)
    if (!d.completed) out.push(`o dump ${o.dump} não terminou ("-- Dump completed on" ausente)`)
  }
  if (!nonEmpty(o.retrato)) out.push(`o retrato dos GRANT ${o.retrato} não existe ou está vazio`)
  else {
    const text = readRetrato(o.retrato)
    const missing = retratoAccounts(o.accounts).filter(a => !text.includes(`\`${a.user}\`@\`${a.host}\``))
    if (missing.length) out.push(`o retrato ${o.retrato} não traz o SHOW GRANTS de ${missing.map(accountSql).join(', ')}`)
  }
  return { problems: out, dumpAt }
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

/** Os seis gatilhos da 091 num schema: os que faltam e os que diferem na tabela, no momento, no evento ou no corpo (D-AU60). O
 *  `EVENT_OBJECT_SCHEMA` (no MariaDB 10.4 o TRIGGER_SCHEMA varre todos os bancos — `cutover-probe.ts`). */
export async function freezeTriggerProblems(conn: Pick<Connection, 'query'>, schema: string): Promise<{ missing: string[]; different: string[] }> {
  const [rows] = await conn.query(`SELECT TRIGGER_NAME AS t, EVENT_OBJECT_TABLE AS tbl, ACTION_TIMING AS timing, EVENT_MANIPULATION AS ev,
      ACTION_STATEMENT AS body FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA = ? AND TRIGGER_NAME IN (?)`,
  [schema, TENANT_FREEZE_TRIGGERS]) as unknown as [any[]]
  const found = new Map(rows.map(r => [String(r.t), r]))
  const missing: string[] = [], different: string[] = []
  for (const s of TENANT_FREEZE_SPECS) {
    const r = found.get(s.name)
    if (!r) { missing.push(s.name); continue }
    if (String(r.tbl) !== s.table || String(r.timing).toUpperCase() !== 'BEFORE' || String(r.ev).toUpperCase() !== s.event) {
      different.push(`${s.name} diferente (${r.timing} ${r.ev} em ${r.tbl})`)
    } else if (normalizeTriggerBody(String(r.body ?? '')) !== TENANT_FREEZE_BODY) different.push(`${s.name} diferente (o corpo não é o da 091)`)
  }
  return { missing, different }
}

async function currentUser(conn: Pick<Connection, 'query'>): Promise<string> {
  const [rows] = await conn.query('SELECT CURRENT_USER() AS u') as unknown as [any[]]
  return String(rows[0]?.u ?? '')
}

async function openSessions(conn: Pick<Connection, 'query'>, user: string): Promise<number> {
  const [rows] = await conn.query('SELECT COUNT(*) AS n FROM information_schema.PROCESSLIST WHERE USER = ?', [user]) as unknown as [any[]]
  return Number(rows[0]?.n ?? 0)
}

/** As sessões abertas do setes-api e da conta do serviço (D-AU59: a 3000 e a 3004 PARADAS durante o ato) — na (a) e de novo na (h). Pelo
 *  nome da conta: a sessão fechada por ociosidade não conta, e por isso o script sonda também as portas (re-gate R-S3). */
export async function openSessionProblems(conn: Pick<Connection, 'query'>, A: WindowAccounts): Promise<string[]> {
  const out: string[] = []
  for (const [a, what] of [[A.setesApi, 'o setes-api, 3000'], [A.service, 'a auth-api, 3004']] as const) {
    const n = await openSessions(conn, a.user)
    if (n) out.push(`${n} sessão(ões) aberta(s) da ${accountSql(a)} (${what}): o serviço fica parado durante o ato (D-AU59)`)
  }
  return out
}

/** O que a conta JÁ tem, no recorte, além do que a (b) lhe dá: a (b) só ACRESCENTA, e essa sobra a pararia depois de aplicar (re-gates
 *  R-A7 e R-S5). A linha estranha e o GRANT OPTION também. */
export async function surplusBeyond(conn: Pick<Connection, 'query'>, a: Account, target: readonly string[],
  only: (object: string) => boolean = () => true): Promise<string[]> {
  const got = readGrantLines(await showGrants(conn, a))
  const want = parseGrants(target)
  const out = [...got.unknown.map(l => `${accountSql(a)}: linha que a leitura não reconhece — ${l}`), ...got.grantOption.map(x => `${accountSql(a)}: WITH GRANT OPTION em ${x}`)]
  for (const [obj, privs] of got.map) {
    if (!only(obj)) continue
    for (const [n, c] of privs) {
      const w = want.get(obj)?.get(n)
      const extra = w === undefined || (w !== '*' && (c === '*' || [...c].some(x => !w.has(x))))
      if (extra) out.push(`${accountSql(a)}: sobra que a (b) não tira — ${obj} ${n}${c === '*' ? '' : `(${[...c].sort().join(',')})`}`)
    }
  }
  return out
}

/** O que daria ao setes-api ou ao sync o poder de desfazer o congelamento (DROP TRIGGER, TRUNCATE, ALTER) — gate A19. */
const FREEZE_BREAKERS = ['ALL PRIVILEGES', 'TRIGGER', 'DROP', 'ALTER']

export async function windowPreconditions(c: WindowConnections, o: WindowActOptions): Promise<{ problems: string[]; warnings: string[]; dumpAt: string | null }> {
  const problems: string[] = [], warnings: string[] = []
  const A = o.accounts
  // os bancos e o ambiente
  const pair = namePairProblem(o.central, o.auth)
  if (pair) return { problems: [pair], warnings, dumpAt: null }
  if (isRealNames(o)) {
    // com os nomes reais, as contas são as da produção (numa chamada direta, a dona das views não troca — re-gate R-A5)
    const off = (Object.keys(PRODUCTION_ACCOUNTS) as (keyof WindowAccounts)[]).filter(k => userHost(A[k]) !== userHost(PRODUCTION_ACCOUNTS[k]))
    if (off.length) return { problems: off.map(k => `com os nomes reais, a conta ${k} é a da produção (${userHost(PRODUCTION_ACCOUNTS[k])}), não ${userHost(A[k])}`), warnings, dumpAt: null }
  }
  if (o.production) {
    return { problems: ['em produção o ato espera a P-37: o SELECT do ato da credencial no setes_central (D-AU50 (2)) — o DEPLOY.E1.P2'], warnings, dumpAt: null }
  }
  const onlyWhenApplying = (msg: string) => (o.apply ? problems : warnings).push(msg)
  if (!o.setesApiStopped) onlyWhenApplying('falta --confirmo-setes-api-parado: o ato só corre com o setes-api parado')
  for (const p of o.listeningPorts ?? []) onlyWhenApplying(`a porta ${p} responde: o serviço dela segue no ar (D-AU59)`)
  // quem cada conexão é (gate S2)
  const me = { admin: await currentUser(c.admin), setes: await currentUser(c.setesMigration), auth: await currentUser(c.authMigration) }
  if (me.setes !== userHost(A.setesMigration)) problems.push(`a conexão da migração da casa é ${me.setes}, não ${userHost(A.setesMigration)}`)
  if (me.auth !== userHost(A.migration)) problems.push(`a conexão da migração da auth-api é ${me.auth}, não ${userHost(A.migration)}`)
  if ([userHost(A.migration), userHost(A.service), ...(isRealNames(o) ? [userHost(A.setesMigration)] : [])].includes(me.admin)) {
    problems.push(`a conexão administrativa é ${me.admin}, uma conta do ato`)
  }
  const [adminRows] = await c.admin.query('SHOW GRANTS') as unknown as [Record<string, unknown>[]]
  const ag = readGrantLines(adminRows.map(r => String(Object.values(r)[0])))
  if (!ag.map.get('*.*')?.has('ALL PRIVILEGES') || !ag.grantOption.includes('*.*')) {
    problems.push(`a conexão administrativa ${me.admin} sem ALL PRIVILEGES … WITH GRANT OPTION no *.* (a (b), a (c) e a (f) a pedem)`)
  }
  // as contas existem; nenhuma outra linha com os nomes delas, nem anônima, nem com @ no nome (gate A10)
  const named = [A.service, A.migration, A.owner, A.setesApi, A.setesMigration, A.setesSync, ...(managesViewDefiner(o) ? [A.viewDefiner] : [])]
  const [rows] = await c.admin.query("SELECT User AS user, Host AS host FROM mysql.user WHERE User IN (?) OR User = '' OR User LIKE '%@%'",
    [[...new Set(named.map(a => a.user))]]) as unknown as [any[]]
  const exists = (a: Account) => rows.some(r => r.user === a.user && r.host === a.host)
  for (const a of [A.service, A.migration, A.setesApi, A.setesMigration, A.setesSync]) if (!exists(a)) problems.push(`a conta ${accountSql(a)} não existe`)
  for (const r of rows) {
    if (r.user === '') problems.push(`linha anônima ''@'${r.host}' sombreia as contas do ato (ops/grants.sql §4)`)
    else if (String(r.user).includes('@')) problems.push(`conta com @ no nome: '${r.user}'@'${r.host}' passaria pelas listas positivas`)
    else if (!named.some(a => a.user === r.user && a.host === r.host)) problems.push(`linha '${r.user}'@'${r.host}' ao lado da conta do ato com esse nome (ops/grants.sql §4)`)
  }
  // a migração da casa: TRIGGER no central (a (d)) e UPDATE no registro (a (g))
  if (exists(A.setesMigration)) {
    const g = parseGrants(await showGrants(c.admin, A.setesMigration))
    if (!hasPrivilege(g, 'TRIGGER', o.central)) problems.push(`${accountSql(A.setesMigration)} sem TRIGGER no ${o.central} (os gatilhos do central)`)
    if (!hasPrivilege(g, 'UPDATE', o.central, 'tb_interface_has_privilege')) problems.push(`${accountSql(A.setesMigration)} sem UPDATE no registro do ${o.central}`)
  }
  // os conjuntos que a (b) não muda: a migração da auth-api inteira (§1b); a do serviço fora do banco da casa (com os nomes reais)
  if (exists(A.migration)) problems.push(...(await grantDifferences(c.admin, A.migration, migrationAccountGrants(o.production, A.migration))).map(p => `${p} (ops/grants.sql §1b)`))
  if (exists(A.service)) {
    problems.push(...isRealNames(o)
      ? await grantDifferences(c.admin, A.service, serviceAccountGrants(o.production, A.service), obj => obj !== `\`${o.auth}\`.*`)
      : await grantDifferences(c.admin, A.service, [], () => false))
  }
  // a conta-dona travada, sem sobra que a (b) não tiraria; a dona das views, se já existe, idem
  const owner = await c.admin.query(`SHOW CREATE USER ${accountSql(A.owner)}`).then(([r]) => String(Object.values((r as any[])[0])[0]), () => '')
  if (!owner) problems.push(`a conta-dona ${accountSql(A.owner)} não existe`)
  else {
    if (!/\bACCOUNT LOCK\b/.test(owner)) problems.push(`a conta-dona ${accountSql(A.owner)} não está travada (ACCOUNT LOCK)`)
    problems.push(...await surplusBeyond(c.admin, A.owner, ownerWindowGrants(o.auth, A.owner), ownerObjects(o)))
  }
  if (managesViewDefiner(o) && exists(A.viewDefiner)) {
    problems.push(...await surplusBeyond(c.admin, A.viewDefiner, viewDefinerStatements(o.central, o.auth, A.viewDefiner).filter(s => s.startsWith('GRANT'))))
  }
  // ninguém do setes-api nem da auth-api conectado (D-AU59: a 3000 e a 3004 PARADAS durante o ato)
  for (const p of await openSessionProblems(c.admin, A)) onlyWhenApplying(p)
  // os clientes: os seis gatilhos da 091 em todo cliente vivo (D-AU57, D-AU60); os inativos sem eles são aviso
  const inst = await institutions(c.admin, o.central)
  const schemas = await existingSchemas(c.admin, inst.map(i => i.schema).filter(Boolean))
  const live: string[] = []
  for (const i of inst) {
    if (!schemas.has(i.schema)) { if (i.live) problems.push(`estabelecimento ${i.id}: o schema ${i.schema || '(vazio)'} não existe`); continue }
    if (i.live) live.push(i.schema)
    const t = await freezeTriggerProblems(c.admin, i.schema)
    if (!t.missing.length && !t.different.length) continue
    if (i.live) {
      if (t.missing.length) problems.push(`${i.schema}: sem ${t.missing.join(', ')} (a 091 do setes-api)`)
      for (const d of t.different) problems.push(`${i.schema}: ${d} — a 091 do setes-api`)
    } else warnings.push(`${i.schema} (inativo): ${t.missing.length + t.different.length} gatilho(s) da 091 ausente(s) ou diferente(s) — fora do recorte do runner (D-AU57)`)
  }
  problems.push(...await structuralProblems(c.admin, o.central, { production: o.production }))
  // o setes-api e o sync sem o poder de desfazer o congelamento, no central e nos clientes vivos (gate A19)
  for (const a of [A.setesApi, A.setesSync]) {
    if (!exists(a)) continue
    const g = readGrantLines(await showGrants(c.admin, a))
    problems.push(...g.unknown.map(l => `${accountSql(a)}: linha que a leitura não reconhece — ${l}`), ...g.grantOption.map(x => `${accountSql(a)}: WITH GRANT OPTION em ${x}`))
    for (const db of [o.central, ...live]) {
      const bad = FREEZE_BREAKERS.filter(p => privilegesOn(g.map, db, '*').has(p))
      if (bad.length) problems.push(`${accountSql(a)} com ${bad.join(', ')} no ${db}: desfaria o congelamento`)
    }
  }
  // o catálogo: sem chave repetida nem fora da forma (a (g) deriva por ela); com os nomes reais, sem problema nenhum do registro
  const decl = loadRegistryDeclaration()
  const cp = registryCatalogProblems(await readCatalogFacts(c.admin, `\`${o.central}\``), decl.consumed, decl.reserved)
  if (cp.duplicateKeys.length || cp.nonCanonicalKeys.length) {
    problems.push(`o catálogo do ${o.central} tem chave repetida ou fora da forma (${[...cp.duplicateKeys, ...cp.nonCanonicalKeys].join(', ')}): a (g) não deriva`)
  } else if (isRealNames(o) && problemCount(cp)) problems.push(`o catálogo do ${o.central} tem ${problemCount(cp)} problema(s) do registro`)
  // o total de pares da (g) é o do ensaio (antes de gravar qualquer coisa — re-gate R-A1)
  if (o.expectedPairs !== null && !cp.duplicateKeys.length && !cp.nonCanonicalKeys.length) {
    const n = (await derivedConfigurePairs(c.admin, o.central)).length
    if (n !== o.expectedPairs) problems.push(`o --pares diz ${o.expectedPairs} e o registro tem ${n} par(es) (tela, CONFIGURAR) derivado(s): ensaie de novo`)
  }
  // o dump e o retrato
  const files = fileProblems(o, live)
  problems.push(...files.problems)
  // o fato ainda NULL
  const [fact] = await c.admin.query(`SELECT cutover_at AS f FROM \`${o.auth}\`.tb_access_write_cutover WHERE id = 1`) as unknown as [any[]]
  if (!fact.length) problems.push(`${o.auth}.tb_access_write_cutover sem a linha id = 1`)
  else if (fact[0].f !== null) problems.push(`o fato da janela já foi gravado (${String(fact[0].f)}): o ato já correu`)
  return { problems, warnings, dumpAt: files.dumpAt }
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

/** (g): os pares saem (`deleted = 'S'`), conferidos pelas linhas afetadas. */
export async function removeDerivedPairs(conn: Pick<Connection, 'query'>, central: string, pairs: readonly { interfaceId: number }[]): Promise<string[]> {
  if (!pairs.length) return []
  const [res] = await conn.query(`UPDATE \`${central}\`.tb_interface_has_privilege SET deleted = 'S', updated_at = UTC_TIMESTAMP()
    WHERE tb_privilege_id = ? AND deleted = 'N' AND tb_interface_id IN (?)`, [CONFIGURE_ID, pairs.map(p => p.interfaceId)]) as unknown as [{ affectedRows: number }]
  return Number(res.affectedRows) === pairs.length ? [] : [`o UPDATE tirou ${res.affectedRows} linha(s), não ${pairs.length}`]
}

/** (h): nenhum par derivado vivo depois da (g). */
export async function pairsLeftProblems(conn: Pick<Connection, 'query'>, central: string): Promise<string[]> {
  return (await derivedConfigurePairs(conn, central)).map(p => `o par ${p.key} × CONFIGURAR segue vivo`)
}

/** (i): o fato, só se ainda NULL; conferido pelas linhas afetadas e relido. */
export async function writeWindowFact(conn: Pick<Connection, 'query'>, auth: string): Promise<string[]> {
  const [res] = await conn.query(`UPDATE \`${auth}\`.tb_access_write_cutover SET cutover_at = UTC_TIMESTAMP() WHERE id = 1 AND cutover_at IS NULL`) as unknown as [{ affectedRows: number }]
  const [[f]] = await conn.query(`SELECT cutover_at AS f FROM \`${auth}\`.tb_access_write_cutover WHERE id = 1`) as unknown as [any[]]
  return Number(res.affectedRows) === 1 && f?.f != null ? [] : [`o fato não foi gravado (linhas ${res.affectedRows}, fato ${String(f?.f)})`]
}

// ── as estruturais ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Cada estabelecimento vivo tem um nome que a regra das procedures aceita e as duas tabelas (na (a): só lendo, antes de gravar). */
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

/** Os objetos da conta-dona que a (b) mexe: o banco da casa e o fato. */
const ownerObjects = (o: WindowActOptions) => (obj: string): boolean => obj === `\`${o.auth}\`.*` || obj === `\`${o.auth}\`.\`tb_access_write_cutover\``

/** As conferências de GRANT do ato (a (b) depois de aplicar e a (h)). Com os nomes reais, o conjunto INTEIRO da conta do serviço. */
export async function grantProblems(c: Pick<WindowConnections, 'admin'>, o: WindowActOptions): Promise<string[]> {
  const A = o.accounts
  const out: string[] = []
  const houseOnly = (obj: string) => obj === `\`${o.auth}\`.*`
  out.push(...await grantDifferences(c.admin, A.service, isRealNames(o) ? serviceAccountGrants(o.production, A.service) : [serviceHouseGrant(o.auth, A.service)],
    isRealNames(o) ? undefined : houseOnly))
  out.push(...await grantDifferences(c.admin, A.owner, ownerWindowGrants(o.auth, A.owner), ownerObjects(o)))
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

/** A mensagem do erro, curta (o ato da credencial já tira dado pessoal da dele; aqui só se corta). */
function errorText(e: unknown): string {
  const err = e as { code?: string; sqlMessage?: string; message?: string }
  const text = err?.code ? `${err.code}: ${err.sqlMessage ?? err.message ?? ''}` : String(err?.message ?? e)
  return text.length > 2000 ? `${text.slice(0, 2000)}…` : text
}

export async function runWindowAct(c: WindowConnections, o: WindowActOptions): Promise<WindowActReport> {
  const A = o.accounts
  const r: WindowActReport = { applied: o.apply, problems: [], warnings: [], steps: [], credentials: null, configurePairs: [], factWritten: false }
  const stop = (step: string, problems: string[]): boolean => {
    if (!problems.length) return false
    r.problems.push(...problems.map(p => `${step}: ${p}`))
    return true
  }
  let at = '(a)'
  let wrote: string | null = null   // o último passo que começou a gravar (o relatório da parada)
  try {
    // (a)
    const pre = await windowPreconditions(c, o)
    r.warnings.push(...pre.warnings)
    if (stop('(a)', pre.problems)) return r
    r.steps.push(`(a) pré-condições conferidas — o dump terminou em ${pre.dumpAt ?? '?'} (escolha 14: o de logo antes do ato)`)
    // (b)
    at = '(b)'
    const grants = await windowGrantStatements(c.admin, o)
    if (o.apply) { wrote = at; for (const s of grants) await c.admin.query(s) }
    if (o.apply && stop('(b)', await grantProblems(c, o))) return r
    r.steps.push(`(b) ${o.apply ? 'aplicado' : 'aplicaria'}: ${grants.length} instrução(ões) de GRANT (§1, §2d (d)${managesViewDefiner(o) ? ', §2e' : ''})`)
    // (c)
    at = '(c)'
    const tw = { house: o.auth, definer: `${A.owner.user}@${A.owner.host}`, allowDisposable: o.auth.startsWith('auth_api_adv') }
    if (o.apply) { wrote = at; await installTenantWriters(c.admin, tw); if (stop('(c)', await verifyTenantWriters(c.admin, tw))) return r }
    r.steps.push(`(c) ${o.apply ? 'instaladas e conferidas' : 'instalaria'}: as procedures com DEFINER ${tw.definer}`)
    // (d) — a lista positiva do central: a conta do SERVIÇO (não o banco) e a migração da casa; a do sync só no vínculo `kind = 'SYNC'`
    at = '(d)'
    const fz = { central: o.central, auth: A.service.user, migration: A.setesMigration.user, sync: A.setesSync.user, apply: o.apply }
    if (o.apply) { wrote = at; await installAccessFreeze(c.setesMigration, fz); if (stop('(d)', await verifyAccessFreeze(c.setesMigration, fz))) return r }
    r.steps.push(`(d) ${o.apply ? 'instalados e conferidos' : 'instalaria'}: os gatilhos do ${o.central} (migração ${A.setesMigration.user}, sync ${A.setesSync.user})`)
    // (e) — o ato da credencial ANTES das views (D-AU59): a `vw_user_link` da janela lê a credencial do banco da casa
    at = '(e)'
    if (o.apply) wrote = at
    r.credentials = await migrateCredentials(c.authMigration, { sourceDb: o.central, targetDb: o.auth, commit: o.apply })
    r.steps.push(`(e) ato da credencial ${o.apply ? 'gravado' : 'ensaiado'}: ${JSON.stringify(r.credentials.credentials)}`)
    // (f)
    at = '(f)'
    const vw = { stage: 'window' as const, central: o.central, auth: o.auth, definer: accountSql(A.viewDefiner), apply: o.apply }
    if (stop('(f)', await missingPrerequisites(c.admin, vw))) return r
    if (o.apply) {
      wrote = at
      await installAccessViews(c.admin, vw)
      const problems = await verifyAccessViews(c.admin, vw)
      for (const v of STAGE_VIEWS.window) {
        // as colunas do contrato, não `SELECT 1`: numa view fundida a coluna só da lista de saída também é conferida (gates A14, S8)
        const cols = (VIEW_COLUMNS[v] ?? []).map(col => `\`${col}\``).join(', ') || '1'
        await c.admin.query(`SELECT ${cols} FROM \`${o.central}\`.\`${v}\` LIMIT 1`).catch(e => { problems.push(`${v}: a leitura falhou (${e?.code ?? e?.message})`) })
      }
      const [defs] = await c.admin.query('SELECT TABLE_NAME AS v, DEFINER AS d FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (?)',
        [o.central, STAGE_VIEWS.window]) as unknown as [any[]]
      for (const d of defs) if (String(d.d) !== `${A.viewDefiner.user}@${A.viewDefiner.host}`) problems.push(`${d.v}: DEFINER ${d.d}`)
      if (stop('(f)', problems)) return r
    }
    r.steps.push(`(f) ${o.apply ? 'criadas e conferidas' : 'criaria'}: ${STAGE_VIEWS.window.join(', ')} com DEFINER ${accountSql(A.viewDefiner)}`)
    // (g)
    at = '(g)'
    const pairs = await derivedConfigurePairs(c.setesMigration, o.central)
    r.configurePairs = pairs.map(p => `${p.key} × CONFIGURAR`)
    if (o.expectedPairs !== null && pairs.length !== o.expectedPairs) {
      stop('(g)', [`o ensaio contou ${o.expectedPairs} par(es) e agora são ${pairs.length}: o registro mudou — ensaie de novo`])
      return r
    }
    if (o.apply && pairs.length) { wrote = at; if (stop('(g)', await removeDerivedPairs(c.setesMigration, o.central, pairs))) return r }
    r.steps.push(`(g) ${o.apply ? 'saíram' : 'sairiam'} ${pairs.length} par(es) (tela, CONFIGURAR) derivado(s) (D-AU29)`)
    // (h)
    at = '(h)'
    if (o.apply) {
      if (stop('(h)', [...await grantProblems(c, o), ...await pairsLeftProblems(c.setesMigration, o.central), ...await openSessionProblems(c.admin, A)])) return r
    }
    r.steps.push(`(h) ${o.apply ? 'GRANT e pares conferidos' : 'conferiria os GRANT e os pares'}`)
    // (i)
    at = '(i)'
    if (o.apply) {
      wrote = at
      if (stop('(i)', await writeWindowFact(c.authMigration, o.auth))) return r
      r.factWritten = true
    }
    r.steps.push(`(i) ${o.apply ? 'o FATO gravado' : 'gravaria o fato'} pela ${accountSql(A.migration)}`)
  } catch (e) {
    r.problems.push(`${at}: exceção — ${errorText(e)} — passos já feitos: ${r.steps.length ? r.steps.map(s => s.slice(0, 3)).join(' ') : 'nenhum'}`)
  } finally {
    if (o.apply && !r.factWritten && wrote && r.problems.length) r.warnings.push(stoppedNote(o, at, wrote, r))
  }
  return r
}

/** O que fica quando o `--vai` para depois de gravar algo (re-gates R-A1, R-A4, R-S1, R-S2). */
export function stoppedNote(o: WindowActOptions, at: string, wrote: string, r: Pick<WindowActReport, 'steps'>): string {
  const parts = [`o --vai parou na ${at}${wrote === at ? ', que já tinha começado a gravar (no todo ou em parte)' : ''}`]
  parts.push(at === '(i)' && wrote === '(i)'
    ? `o fato PODE ter sido gravado: leia-o antes de qualquer coisa (SELECT cutover_at FROM \`${o.auth}\`.tb_access_write_cutover WHERE id = 1)`
    : 'o fato segue NULL; a re-execução refaz por cima')
  if (r.steps.some(s => s.startsWith('(e)'))) {
    parts.push('a credencial já foi copiada: a 3004 e a 3000 seguem PARADAS até a re-execução gravar o fato, ou até a volta pelo dump (D-AU59)')
  }
  return parts.join('; ')
}
