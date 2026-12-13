// O APLICADOR das views do CENTRAL (auth-api:AUTH.E2.P5, mudança 6; D-AU35, D-AU36): `scripts/access-views.ts` e a suíte ao vivo. Molde
// `src/ops/access-freeze.ts`: ENSAIO por padrão (o SQL e a conferência, sem escrever); `--vai` aplica e confere. Duas etapas:
//   - `additive` (D-AU36): só a `vw_interface_privilege` — sobre a `vw_interface_catalog` que JÁ existe (o `sql/70`); não toca a
//     `vw_user_link`. No dev com o "vai" antes do passeio da `AUTH.E2.P7.T5`; na produção antes do 1º boot (`DEPLOY.E1.P2.T7`).
//   - `window` (D-AU35): o resto do central (catálogo, vínculo com a credencial, par) — no ato da janela (`AUTH.E2.P7.T10`).
// As views POR SCHEMA são do setes-api (`setes-api:AUTH.E7.P2.T6`), pelo mesmo texto (`auth-api/access-views`).
import type { Connection } from 'mysql2/promise'
import { centralViewStatements, VIEW_COLUMNS, DEFINER_RE, type CentralStage } from '../access-views/views'

const CENTRAL_RE = /^(setes_central|auth_api_adv[a-z0-9_]*)$/
const AUTH_RE = /^(auth_api|auth_api_adv[a-z0-9_]*)$/

export interface AccessViewsOptions { stage: CentralStage; central: string; auth: string | null; definer: string | null; apply: boolean }

/** As views que cada etapa cria (e confere). */
export const STAGE_VIEWS: Readonly<Record<CentralStage, readonly string[]>> = Object.freeze({
  additive: ['vw_interface_privilege'],
  window: ['vw_interface_catalog', 'vw_user_link', 'vw_interface_privilege'],
})

/** Lista FECHADA: `--stage additive|window --central <banco> [--auth <banco>] [--definer "'conta'@'host'"] [--vai]`. Sem `--vai` é ensaio. */
export function parseAccessViewsArgs(argv: readonly string[]): AccessViewsOptions | { errors: string[] } {
  const errors: string[] = []
  const v: Record<string, string> = {}
  let apply = false
  const seen = new Set<string>()
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (seen.has(a)) { errors.push(`argumento repetido: ${a}`); continue }
    seen.add(a)
    if (['--stage', '--central', '--auth', '--definer'].includes(a)) v[a] = argv[++i] ?? ''
    else if (a === '--vai') apply = true
    else errors.push(`argumento desconhecido: ${a}`)
  }
  const stage = v['--stage'] as CentralStage
  const central = v['--central'] ?? ''
  const auth = v['--auth'] === undefined ? null : v['--auth']
  const definer = v['--definer'] === undefined ? null : v['--definer']
  if (stage !== 'additive' && stage !== 'window') errors.push('--stage: additive (só a view do par, D-AU36) ou window (o ato da janela, D-AU35)')
  if (!CENTRAL_RE.test(central)) errors.push('--central: setes_central, ou o central falso auth_api_adv*')
  if (stage === 'window' && auth === null) errors.push('--auth: a etapa window exige o banco da auth-api (a vw_user_link lê a credencial)')
  if (stage === 'additive' && auth !== null) errors.push('--auth: a etapa additive não usa o banco da auth-api')
  if (auth !== null && !AUTH_RE.test(auth)) errors.push('--auth: auth_api, ou o banco falso auth_api_adv*')
  if (definer !== null && !DEFINER_RE.test(definer)) errors.push("--definer: 'conta'@'host' (a conta de migração que roda o ato)")
  return errors.length ? { errors } : { stage, central, auth, definer, apply }
}

/** Os comandos da etapa (o `SET NAMES` à frente). */
export function accessViewsStatements(o: AccessViewsOptions): string[] {
  return centralViewStatements({ central: o.central, stage: o.stage, ...(o.auth === null ? {} : { auth: o.auth }),
    ...(o.definer === null ? {} : { definer: o.definer }) })
}

/** O que a etapa precisa ANTES de aplicar: a additive exige a `vw_interface_catalog` (do `sql/70`) e as tabelas que a view do par lê. */
export async function missingPrerequisites(conn: Pick<Connection, 'query'>, o: AccessViewsOptions): Promise<string[]> {
  const need = ['tb_privilege', 'tb_interface_has_privilege', 'tb_interface_has_config', 'tb_interface_has_field', 'tb_interface',
    ...(o.stage === 'additive' ? ['vw_interface_catalog'] : ['tb_user', 'tb_institution', 'tb_institution_has_user'])]
  const [rows] = await conn.query(`SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (?)`, [o.central, need])
  const have = new Set((rows as any[]).map(r => String(r.t)))
  const out = need.filter(t => !have.has(t)).map(t => `${o.central}.${t} não existe`)
  if (o.auth !== null) {
    const [c] = await conn.query(`SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'tb_user_credential'`, [o.auth])
    if ((c as any[]).length === 0) out.push(`${o.auth}.tb_user_credential não existe`)
  }
  return out
}

/** Aplica a etapa (só com `apply`). Recusa se falta pré-requisito. Devolve as views criadas. */
export async function installAccessViews(conn: Pick<Connection, 'query'>, o: AccessViewsOptions): Promise<string[]> {
  if (!o.apply) throw new Error('ensaio: nada se aplica sem --vai')
  const missing = await missingPrerequisites(conn, o)
  if (missing.length) throw new Error(`recusado: ${missing.join('; ')}`)
  for (const s of accessViewsStatements(o)) await conn.query(s)
  return [...STAGE_VIEWS[o.stage]]
}

/** Confere no banco: cada view da etapa existe e tem as colunas do CONTRATO, na ordem. Devolve as divergências (vazio = em dia). */
export async function verifyAccessViews(conn: Pick<Connection, 'query'>, o: AccessViewsOptions): Promise<string[]> {
  const problems: string[] = []
  for (const view of STAGE_VIEWS[o.stage]) {
    const [cols] = await conn.query(`SELECT c.COLUMN_NAME AS c FROM information_schema.COLUMNS c
      JOIN information_schema.VIEWS v ON v.TABLE_SCHEMA = c.TABLE_SCHEMA AND v.TABLE_NAME = c.TABLE_NAME
      WHERE c.TABLE_SCHEMA = ? AND c.TABLE_NAME = ? ORDER BY c.ORDINAL_POSITION`, [o.central, view])
    const got = (cols as any[]).map(r => String(r.c))
    if (got.length === 0) problems.push(`${o.central}.${view}: a view não existe`)
    else if (got.join(',') !== VIEW_COLUMNS[view].join(',')) problems.push(`${o.central}.${view}: colunas ${got.join(', ')} (o contrato: ${VIEW_COLUMNS[view].join(', ')})`)
  }
  return problems
}
