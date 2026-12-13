import 'dotenv/config'
import crypto from 'crypto'
import mysql, { Connection } from 'mysql2/promise'
import { AuthDbConfig } from '../db/config'
import { runMigrations } from '../db/migrations'
import { createAuthPool } from '../db/pool'
import { withAccessWrite, ACCESS_WRITE_CUTOVER_PENDING } from '../access-write/with-access-write'
import { assertAccessWriteCutoverInstalled, accessWriteCutoverProblems } from '../access-write/cutover-probe'

/**
 * auth-api:AUTH.E2.P4, mudança 2 — o FATO DA JANELA ao vivo, num banco DESCARTÁVEL `auth_api_adv_p4_<tag>` (criado e apagado aqui), com a
 * conta administrativa da suíte no papel do ATO e a conta do serviço (`auth_api`, AUTH_LIVE_SERVICE_PASSWORD) no papel do serviço:
 * INSERT com valor recusado; a passagem NULL → valor grava o instante do MOTOR (o valor mandado é ignorado); a 2ª gravação e a volta a NULL
 * recusadas; DELETE e REPLACE recusados; a conta `auth_api` recusada mesmo com o fato NULL; `withAccessWrite` 409 antes e passa depois;
 * a sonda do boot passa e acusa o gatilho que some.
 */
const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
const servicePassword = process.env.AUTH_LIVE_SERVICE_PASSWORD ?? ''
const host = process.env.DB_HOST ?? '127.0.0.1'
const port = Number(process.env.DB_PORT ?? 3306)
const tag = crypto.randomBytes(3).toString('hex')
const DB = `auth_api_adv_p4_${tag}`

const cfg = (database: string): AuthDbConfig => ({ host, port, user: admin.user, password: admin.password, database })
let root: Connection
const T = () => `\`${DB}\`.\`tb_access_write_cutover\``

beforeAll(async () => {
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente no .env — a suíte ao vivo precisa do usuário administrativo do dev')
  root = await mysql.createConnection({ host, port, user: admin.user, password: admin.password })
  await runMigrations(cfg(DB))
})

afterAll(async () => {
  if (!/^auth_api_adv_p4_[0-9a-f]{6}$/.test(DB)) throw new Error(`recusa apagar ${DB}`)
  await root.query(`DROP DATABASE IF EXISTS \`${DB}\``)
  await root.end()
})

describe('fato da janela (003) em descartável', () => {
  it('a migration nasce a linha id = 1 com o fato NULL, e a sonda do boot passa', async () => {
    const [rows] = await root.query<any[]>(`SELECT id, cutover_at, deleted FROM ${T()}`)
    expect(rows).toEqual([{ id: 1, cutover_at: null, deleted: 'N' }])
    const pool = createAuthPool(cfg(DB))
    try {
      await expect(assertAccessWriteCutoverInstalled(pool)).resolves.toMatch(/3 gatilhos/)
    } finally { await pool.end() }
  })

  it('withAccessWrite antes do fato: 409 e nada gravado', async () => {
    const pool = createAuthPool(cfg(DB))
    try {
      await pool.query('CREATE TABLE probe_write (v INT NOT NULL)')
      await expect(withAccessWrite(async c => { await c.query('INSERT INTO probe_write VALUES (1)') }, pool))
        .rejects.toMatchObject({ statusCode: 409, code: ACCESS_WRITE_CUTOVER_PENDING })
      const [n] = await pool.query<any[]>('SELECT COUNT(*) AS n FROM probe_write')
      expect(Number(n[0].n)).toBe(0)
    } finally { await pool.end() }
  })

  it('INSERT com valor recusado; id ≠ 1 e deleted ≠ N recusados pelo CHECK', async () => {
    await expect(root.query(`INSERT INTO ${T()} (id, cutover_at, created_at) VALUES (1, UTC_TIMESTAMP(), UTC_TIMESTAMP())`)).rejects.toMatchObject({ errno: 1644 })
    await expect(root.query(`INSERT INTO ${T()} (id, created_at) VALUES (2, UTC_TIMESTAMP())`)).rejects.toMatchObject({ errno: 4025 })
    await expect(root.query(`UPDATE ${T()} SET deleted = 'n' WHERE id = 1`)).rejects.toMatchObject({ errno: 4025 })
  })

  it('a conta do serviço (auth_api) é recusada mesmo com o fato NULL', async () => {
    if (!servicePassword) throw new Error('AUTH_LIVE_SERVICE_PASSWORD ausente — a prova da conta do serviço precisa dela')
    const svc = await mysql.createConnection({ host, port, user: 'auth_api', password: servicePassword, database: DB })
    try {
      await expect(svc.query('UPDATE tb_access_write_cutover SET cutover_at = UTC_TIMESTAMP() WHERE id = 1')).rejects.toMatchObject({ errno: 1644 })
      await expect(svc.query('UPDATE tb_access_write_cutover SET updated_at = NULL WHERE id = 1')).rejects.toMatchObject({ errno: 1644 })
    } finally { await svc.end() }
    const [rows] = await root.query<any[]>(`SELECT cutover_at FROM ${T()}`)
    expect(rows[0].cutover_at).toBeNull()
  })

  it('o ATO (conta administrativa): NULL → valor grava o instante do MOTOR, o valor mandado é ignorado', async () => {
    await root.query(`UPDATE ${T()} SET cutover_at = '2001-01-01 00:00:00' WHERE id = 1`)
    const [rows] = await root.query<any[]>(`SELECT cutover_at, updated_at, TIMESTAMPDIFF(SECOND, cutover_at, UTC_TIMESTAMP()) AS age FROM ${T()}`)
    expect(rows[0].cutover_at).not.toBeNull()
    expect(Math.abs(Number(rows[0].age))).toBeLessThanOrEqual(5)
    expect(rows[0].updated_at).toEqual(rows[0].cutover_at)
  })

  it('depois do fato: 2ª gravação, volta a NULL, DELETE e REPLACE recusados', async () => {
    await expect(root.query(`UPDATE ${T()} SET cutover_at = UTC_TIMESTAMP() WHERE id = 1`)).rejects.toMatchObject({ errno: 1644 })
    await expect(root.query(`UPDATE ${T()} SET cutover_at = NULL WHERE id = 1`)).rejects.toMatchObject({ errno: 1644 })
    await expect(root.query(`DELETE FROM ${T()} WHERE id = 1`)).rejects.toMatchObject({ errno: 1644 })
    await expect(root.query(`REPLACE INTO ${T()} (id, cutover_at, created_at) VALUES (1, NULL, UTC_TIMESTAMP())`)).rejects.toMatchObject({ errno: 1644 })
  })

  it('withAccessWrite depois do fato: grava e faz o COMMIT', async () => {
    const pool = createAuthPool(cfg(DB))
    try {
      await withAccessWrite(async c => { await c.query('INSERT INTO probe_write VALUES (7)') }, pool)
      const [n] = await pool.query<any[]>('SELECT v FROM probe_write')
      expect(n).toEqual([{ v: 7 }])
    } finally { await pool.end() }
  })

  it('a sonda do boot acusa o gatilho que some', async () => {
    await root.query(`DROP TRIGGER \`${DB}\`.\`trg_access_write_cutover_bd\``)
    const pool = createAuthPool(cfg(DB))
    try {
      expect(await accessWriteCutoverProblems(pool)).toEqual(['trg_access_write_cutover_bd ausente'])
    } finally { await pool.end() }
  })
})
