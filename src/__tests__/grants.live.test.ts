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
  it('SHOW GRANTS: o banco da casa, as descartáveis e só as 4 tabelas centrais do login (AUTH.E2.P3)', async () => {
    const [rows] = await conn.query<any[]>('SHOW GRANTS FOR CURRENT_USER()')
    const lines = rows.map(r => String(Object.values(r)[0]))
    const nonUsage = lines.filter(l => !/^GRANT USAGE ON \*\.\*/.test(l))
    expect(nonUsage.some(l => l.includes('`auth_api`.*'))).toBe(true)
    expect(nonUsage.some(l => l.includes('`auth\\_api\\_adv%`.*'))).toBe(true)
    const central = nonUsage.filter(l => l.includes('`setes_central`'))
    expect(central.map(l => /`setes_central`\.`([a-z_]+)`/.exec(l)?.[1]).sort())
      .toEqual(['tb_entity', 'tb_institution_has_user', 'tb_user', 'vw_user_link'])
    expect(nonUsage).toHaveLength(6)
  })
})

describe('GRANT do login no banco central (AUTH.E2.P3) — só leitura nas colunas, nunca a senha antiga', () => {
  it('lê o que o login usa', async () => {
    await conn.query('SELECT * FROM setes_central.vw_user_link LIMIT 0')
    await conn.query('SELECT id, nick_trade FROM setes_central.tb_entity LIMIT 0')
    await conn.query('SELECT id, active, deleted FROM setes_central.tb_user LIMIT 0')
    await conn.query('SELECT tb_institution_id, tb_user_id, kind, active, deleted, invited_at, accepted_at, invite_withdrawn_at FROM setes_central.tb_institution_has_user LIMIT 0')
  })
  it('não lê a senha antiga nem a chave de ativação', () => expectDenied('SELECT password FROM setes_central.tb_user LIMIT 0'))
  it('não lê activation_key nem password_set_at', async () => {
    await expectDenied('SELECT activation_key FROM setes_central.tb_user LIMIT 0')
    await expectDenied('SELECT password_set_at FROM setes_central.tb_user LIMIT 0')
  })
  it('não lê as filhas antigas da senha', () => expectDenied('SELECT 1 FROM setes_central.tb_user_password_reset LIMIT 0'))
  it('não escreve coluna fora do aceite (a recusa vem antes de qualquer linha — WHERE 1 = 0)', () =>
    expectDenied('UPDATE setes_central.tb_institution_has_user SET kind = kind WHERE 1 = 0'))
  it('não escreve tb_user', () => expectDenied('UPDATE setes_central.tb_user SET active = active WHERE 1 = 0'))
})
