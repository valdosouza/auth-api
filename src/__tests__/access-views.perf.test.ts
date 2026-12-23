import 'dotenv/config'
import mysql, { Pool } from 'mysql2/promise'
import { createAccessDb, NOW, type AccessDb } from './fixtures/access-views-db'
import { coreReader } from './fixtures/core-readers'
import { listUserPrivileges } from '../user-privilege/user-privilege'

/**
 * auth-api:AUTH.E2.P5, mudança 5 (T2) — a leitura viva mantém o desempenho da A1 depois da troca de dono (D-AU8: sem cache; se pesar,
 * volta ao Valdo com os números — F-3). Molde: `setes-api scripts/measure-access-reads.ts` (a medida da costura A1: p50 sessão 2,2 ms,
 * veredito permitido 4,9, negado 6,6, menu 5–8). Base em DESCARTÁVEL pela montagem comum: o catálogo REAL do dev copiado (só LIDO de
 * `setes_central`), com as configs e os campos vivos (o par derivado), 1.001 estabelecimentos, ~11 mil vínculos com credencial, o cliente
 * medido com 1.000 usuários (20 admin) e ~60 % dos pares concedidos a cada regular. Pool de 20 pela conta do serviço (`auth_api`).
 * 20 leituras de aquecimento e 300 medidas por leitura. Critério da ficha: p50 ≤ 10 ms por leitura; ≤ 15 ms no `accessRows` e na tela.
 */
jest.setTimeout(600_000)

const N = 300, WARM = 20
const CATALOG = ['tb_interface', 'tb_privilege', 'tb_interface_has_privilege', 'tb_interface_has_config', 'tb_interface_has_field']
let db: AccessDb
let pool: Pool
let CLI = ''
const results: Record<string, { p50: number; p95: number; p99: number; max: number }> = {}

function stats(ms: number[]) {
  const s = [...ms].sort((a, b) => a - b)
  const at = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))]
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99), max: s[s.length - 1] }
}
async function timed(fn: () => Promise<unknown>): Promise<number> {
  const t = process.hrtime.bigint()
  await fn()
  return Number(process.hrtime.bigint() - t) / 1e6
}
async function bulk(head: string, rows: unknown[][], size = 5000): Promise<void> {
  for (let i = 0; i < rows.length; i += size) await db.root.query(`${head} VALUES ?`, [rows.slice(i, i + size)])
}

let pairKey = '', pairPriv = '', deniedPriv = ''

beforeAll(async () => {
  db = await createAccessDb('p5m')
  CLI = db.cli
  for (const t of CATALOG) {                                         // o catálogo REAL, só lido do central (colunas não geradas)
    const cols = (await db.rows(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'setes_central' AND table_name = ?
      AND extra NOT LIKE '%GENERATED%' ORDER BY ordinal_position`, [t])).map(r => `\`${r.c}\``).join(', ')
    // auth-api:AUTH.E4.P1: o falso tem a marca `vendor_only` NOT NULL (a forma do script central 89); a origem, antes do 89, não — a cópia
    // preenche a marca como o 89 faz ('S' no grupo "Super", senão 'N')
    const mark = t === 'tb_interface' && !/`vendor_only`/.test(cols)
    await db.root.query(mark
      ? `INSERT INTO ${db.C(t)} (${cols}, \`vendor_only\`) SELECT ${cols}, IF(\`group_default\` = 'Super', 'S', 'N') FROM \`setes_central\`.\`${t}\``
      : `INSERT INTO ${db.C(t)} (${cols}) SELECT ${cols} FROM \`setes_central\`.\`${t}\``)
  }
  const ifaces = await db.rows(`SELECT id FROM ${db.C('tb_interface')} WHERE deleted = 'N'`)
  await db.applyViews()
  const pairs = await db.rows(`SELECT tb_interface_id AS i, tb_privilege_id AS p, interface_key AS k, privilege AS v FROM ${db.C('vw_interface_privilege')}`)
  const insts: unknown[][] = [[1, 'setes_adv_p5m_setes', 'W', 'S', 'N'], [2, CLI, 'W', 'S', 'N']]
  for (let n = 3; n <= 1001; n++) insts.push([n, `setes_adv_p5m_${n}`, 'W', 'S', 'N'])
  await bulk(`INSERT INTO ${db.C('tb_institution')} (id, schema_name, source_kind, active, deleted)`, insts)
  const users: unknown[][] = [], creds: unknown[][] = []
  for (let u = 1; u <= 11001; u++) {
    users.push([u, 'S', NOW, NOW])
    creds.push([u, `u${u}@perf.teste`, 'a'.repeat(32), '2026-12-01 00:00:00', NOW])
  }
  await bulk(`INSERT INTO ${db.C('tb_user')} (id, active, created_at, updated_at)`, users)
  await bulk(`INSERT INTO \`${db.auth}\`.tb_user_credential (tb_user_id, login_email, password_hash, password_set_at, created_at)`, creds)
  const links: unknown[][] = []
  for (let u = 1; u <= 1000; u++) links.push([2, u, u <= 20 ? 'admin' : 'user', 'S', NOW, NOW])
  links.push([1, 1001, 'super', 'S', NOW, NOW])
  for (let n = 3; n <= 1001; n++) for (let k = 0; k < 10; k++) links.push([n, 1002 + (n - 3) * 10 + k, k === 0 ? 'admin' : 'user', 'S', NOW, NOW])
  await bulk(`INSERT INTO ${db.C('tb_institution_has_user')} (tb_institution_id, tb_user_id, kind, active, created_at, updated_at)`,
    links.filter(l => Number(l[1]) <= 11001))
  await bulk(`INSERT INTO \`${CLI}\`.tb_institution_has_interface (tb_institution_id, tb_interface_id, active, created_at, updated_at, deleted)`,
    ifaces.map(r => [2, r.id, 'S', NOW, NOW, 'N']))
  // o par medido no "permitido": concedido a TODO regular; o "negado": um verbo do catálogo sem par nessa interface (acesso + alcance)
  const first = pairs[0]
  pairKey = String(first.k); pairPriv = String(first.v)
  const onIface = new Set(pairs.filter(p => p.i === first.i).map(p => String(p.v)))
  deniedPriv = String((await db.rows(`SELECT description AS d FROM ${db.C('tb_privilege')} WHERE deleted = 'N'`)).map(r => r.d).find(d => !onIface.has(String(d))))
  const grants: unknown[][] = []
  for (let u = 21; u <= 1000; u++) {
    for (const pr of pairs) if ((pr.i === first.i && pr.p === first.p) || (u + pr.i * 7 + pr.p * 13) % 5 < 3) grants.push([u, 2, pr.i, pr.p, 'S', NOW, NOW, 'N'])
  }
  await bulk(`INSERT INTO \`${CLI}\`.tb_user_has_privilege (tb_user_id, tb_institution_id, tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted)`, grants)
  await db.root.query(`ANALYZE TABLE ${db.C('tb_institution_has_user')}, ${db.C('tb_interface_has_privilege')}, ${db.C('tb_interface_has_config')},
    ${db.C('tb_interface_has_field')}, \`${CLI}\`.tb_user_has_privilege, \`${CLI}\`.tb_institution_has_interface, \`${db.auth}\`.tb_user_credential`)
  console.log(`Base: ${ifaces.length} interfaces · ${pairs.length} pares (com o derivado) · ${insts.length} estabelecimentos · ${links.length} vínculos · `
    + `${grants.length} concessões no cliente medido · par medido ${pairKey} × ${pairPriv}, negado × ${deniedPriv}`)
  const service = { user: 'auth_api', password: process.env.AUTH_LIVE_SERVICE_PASSWORD ?? '' }
  if (!service.password) throw new Error('AUTH_LIVE_SERVICE_PASSWORD ausente no .env')
  pool = mysql.createPool({ host: db.host, port: db.port, ...service, database: db.auth, connectionLimit: 20, dateStrings: true, charset: 'utf8mb4' })
  process.env.AUTH_CENTRAL_DB = db.central
})

afterAll(async () => {
  await pool?.end()
  await db?.drop()
  console.log('Medida (ms):\n' + Object.entries(results).map(([k, r]) =>
    `  ${k.padEnd(44)} p50 ${r.p50.toFixed(2)} · p95 ${r.p95.toFixed(2)} · p99 ${r.p99.toFixed(2)} · máx ${r.max.toFixed(2)}`).join('\n'))
})

const regular = (k: number) => 21 + (k * 37) % 980
const admin = (k: number) => 1 + (k % 20)
const q = (name: Parameters<typeof coreReader>[0]) => coreReader(name, db.central, CLI)

const READS: [string, number, (k: number) => Promise<unknown>][] = [
  ['sessão (vw_user_link com a credencial)', 10, k => pool.query(q('sessionOf'), [regular(k), 2, CLI, '2026-12-13 12:00:00'])],
  ['veredito permitido (1 leitura)', 10, k => pool.query(q('accessVerdict'), [regular(k), 2, [pairKey], pairPriv])],
  ['veredito negado (acesso + alcance)', 10, async k => {
    await pool.query(q('accessVerdict'), [regular(k), 2, [pairKey], deniedPriv])
    await pool.query(q('reachableKeys'), [regular(k), 2, [pairKey]])
  }],
  ['veredito admin (1 leitura)', 10, k => pool.query(q('accessVerdict'), [admin(k), 2, [pairKey], pairPriv])],
  ['accessRows regular (o GET /v1/access)', 15, k => pool.query(q('accessRows'), [regular(k), 2])],
  ['accessRows admin', 15, k => pool.query(q('accessRows'), [admin(k), 2])],
  ['tela de permissões (listUserPrivileges)', 15, k => listUserPrivileges(CLI, 2, regular(k), ['users', 'establishment'], pool)],
]

describe('mudança 5 — a leitura viva mantém o desempenho da A1 (D-AU8)', () => {
  it.each(READS)('%s: p50 ≤ %d ms', async (label, limit, fn) => {
    for (let k = 0; k < WARM; k++) await fn(k)
    const ms: number[] = []
    for (let k = 0; k < N; k++) ms.push(await timed(() => fn(k)))
    results[label] = stats(ms)
    expect(results[label].p50).toBeLessThanOrEqual(limit)
  })
  it('as leituras devolvem linhas (a medida não é de resultado vazio)', async () => {
    expect((await pool.query<any[]>(q('accessVerdict'), [regular(1), 2, [pairKey], pairPriv]))[0]).toHaveLength(1)
    expect(((await pool.query<any[]>(q('accessRows'), [admin(1), 2]))[0] as any[]).length).toBeGreaterThan(100)
    expect((await pool.query<any[]>(q('sessionOf'), [regular(1), 2, CLI, '2026-12-13 12:00:00']))[0]).toHaveLength(1)
    expect((await listUserPrivileges(CLI, 2, regular(1), ['users', 'establishment'], pool)).length).toBeGreaterThan(10)
  })
})
