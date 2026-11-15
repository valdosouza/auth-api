import 'dotenv/config'
import mysql, { Connection } from 'mysql2/promise'

/**
 * AUTH.E2.P1.T2 — conferência do GRANT mínimo (ops/grants.sql §3), pela conexão do usuário `auth_api` do dev.
 * Roda com `npm run test:grants` DEPOIS de o ops/grants.sql ser aplicado no dev (exige AUTH_LIVE_SERVICE_PASSWORD).
 */
const host = process.env.DB_HOST ?? '127.0.0.1'
const port = Number(process.env.DB_PORT ?? 3306)
const password = process.env.AUTH_LIVE_SERVICE_PASSWORD ?? ''
let conn: Connection

const DENIED = ['ER_TABLEACCESS_DENIED_ERROR', 'ER_DBACCESS_DENIED_ERROR', 'ER_SPECIFIC_ACCESS_DENIED_ERROR', 'ER_COLUMNACCESS_DENIED_ERROR']

beforeAll(async () => {
  if (!password) throw new Error('AUTH_LIVE_SERVICE_PASSWORD ausente — aplique ops/grants.sql no dev antes desta conferência')
  conn = await mysql.createConnection({ host, port, user: 'auth_api', password })
})
afterAll(async () => { await conn?.end() })

async function expectDenied(sql: string): Promise<void> {
  const err = await conn.query(sql).then(() => null, e => e)
  expect(err).not.toBeNull()
  expect(DENIED).toContain(err.code)
}

describe('GRANT mínimo do usuário auth_api', () => {
  it('não lê o hash em setes_central.tb_user', () => expectDenied('SELECT password FROM setes_central.tb_user LIMIT 1'))
  it('não lê nenhuma tabela de setes_central', () => expectDenied('SELECT 1 FROM setes_central.tb_institution LIMIT 1'))
  it('não cria banco setes_*', () => expectDenied('CREATE DATABASE setes_conferencia_auth'))
  it('não cria banco fiscal_api*', () => expectDenied('CREATE DATABASE fiscal_api_conferencia_auth'))
  it('cria e apaga a cópia descartável auth_api_adv*', async () => {
    await conn.query('CREATE DATABASE IF NOT EXISTS auth_api_adv_conferencia')
    await conn.query('DROP DATABASE auth_api_adv_conferencia')
  })
  it('SHOW GRANTS lista só o banco da casa e as descartáveis', async () => {
    const [rows] = await conn.query<any[]>('SHOW GRANTS FOR CURRENT_USER()')
    const lines = rows.map(r => String(Object.values(r)[0]))
    const nonUsage = lines.filter(l => !/^GRANT USAGE ON \*\.\*/.test(l))
    expect(nonUsage).toHaveLength(2)
    expect(nonUsage.some(l => l.includes('`auth_api`.*'))).toBe(true)
    expect(nonUsage.some(l => l.includes('`auth\\_api\\_adv%`.*'))).toBe(true)
  })
})
