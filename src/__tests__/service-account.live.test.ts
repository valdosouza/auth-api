import 'dotenv/config'
import crypto from 'crypto'
import mysql, { Connection } from 'mysql2/promise'
import { AuthDbConfig } from '../db/config'
import { runMigrations } from '../db/migrations'
import { MIGRATION_ACCOUNT } from '../db/migration-account'
import { liveExecAccount, liveMigrationAccount, migrationConnection, LIVE_HOST, LIVE_PORT } from '../test-setup/live-accounts'

/**
 * auth-api:AUTH.E2.P7.T7 (D-AU50) — as contas novas AO VIVO, num banco DESCARTÁVEL `auth_api_adv_p7s_<tag>` (criado e apagado aqui):
 *  - a de MIGRAÇÃO `auth_api_migration` cria a cópia e aplica 001–005 (como no boot) — os 18 gatilhos (os 15 da 004 e os 3 do registro
 *    da cópia da 005, AUTH.E2.P7.T8) ficam com ela de DEFINER;
 *  - a de TESTE sem DDL `auth_api_adv_exec` grava (INSERT, UPDATE, DELETE) numa cópia e é recusada em CREATE, DROP, TRUNCATE e TRIGGER —
 *    o que a conta do serviço `auth_api` tem no banco da casa depois da janela (ops/grants.sql §1);
 *  - com `@auth_credential_resync = 1` só a conta de migração dispensa o carimbo; a administrativa e a de teste são carimbadas;
 *  - só a conta de migração grava o fato da janela.
 * Roda com `npm run test:live` (AUTH_LIVE_ADMIN_*, AUTH_LIVE_MIGRATION_PASSWORD e AUTH_LIVE_EXEC_PASSWORD no .env do dev).
 */
// AUTH.E2.P7.T7: a 004 refaz os 15 gatilhos (30 DDL) — cada banco novo leva segundos a mais; com a máquina cheia, mais que os 5 s do jest
jest.setTimeout(60_000)

const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
const tag = crypto.randomBytes(3).toString('hex')
const DB = `auth_api_adv_p7s_${tag}`
const MD5 = 'E10ADC3949BA59ABBE56E057F20F883E'
const DENIED = ['ER_TABLEACCESS_DENIED_ERROR', 'ER_DBACCESS_DENIED_ERROR', 'ER_SPECIFIC_ACCESS_DENIED_ERROR']

let root: Connection
let mig: Connection
let exec: Connection

async function expectDenied(c: Connection, sql: string): Promise<void> {
  const err = await c.query(sql).then(() => null, e => e)
  expect([sql.slice(0, 80), err?.code]).toEqual([sql.slice(0, 80), expect.stringMatching(new RegExp(`^(${DENIED.join('|')})$`))])
}
async function updatedAt(id: number): Promise<string | null> {
  const [[r]] = await root.query<any[]>(`SELECT updated_at FROM \`${DB}\`.tb_user_credential WHERE tb_user_id = ?`, [id])
  return r.updated_at
}

beforeAll(async () => {
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente no .env')
  root = await mysql.createConnection({ host: LIVE_HOST, port: LIVE_PORT, user: admin.user, password: admin.password, dateStrings: true })
  const m = liveMigrationAccount()
  const cfg: AuthDbConfig = { host: LIVE_HOST, port: LIVE_PORT, user: m.user, password: m.password, database: DB }
  await runMigrations(cfg)
  mig = await migrationConnection(DB)
  const e = liveExecAccount()
  exec = await mysql.createConnection({ host: LIVE_HOST, port: LIVE_PORT, user: e.user, password: e.password, database: DB, dateStrings: true })
})

afterAll(async () => {
  await mig?.end()
  await exec?.end()
  if (!/^auth_api_adv_p7s_[0-9a-f]{6}$/.test(DB)) throw new Error(`recusa apagar ${DB}`)
  await root?.query(`DROP DATABASE IF EXISTS \`${DB}\``)
  await root?.end()
})

describe('a conta de migração aplica as migrations (como no boot)', () => {
  it('a lista é 001–005', async () => {
    const [rows] = await root.query<any[]>(`SELECT version, name FROM \`${DB}\`.\`_migrations\` WHERE project = 'auth-api' ORDER BY version`)
    expect(rows).toEqual([
      { version: '001', name: 'auth_api_baseline' },
      { version: '002', name: 'user_credential' },
      { version: '003', name: 'access_write_cutover' },
      { version: '004', name: 'migration_account_triggers' },
      { version: '005', name: 'credential_act_child_copy' },
    ])
  })
  it('os 18 gatilhos têm a conta de migração de DEFINER (a 004 refaz os 15, a 005 cria 3 — o REVOKE da B5 não os derruba)', async () => {
    const [rows] = await root.query<any[]>(
      'SELECT DEFINER AS d, COUNT(*) AS n FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? GROUP BY DEFINER', [DB])
    expect(rows.map((r: any) => ({ d: r.d, n: Number(r.n) }))).toEqual([{ d: `${MIGRATION_ACCOUNT}@%`, n: 18 }])
  })
})

describe('a conta de teste sem DDL (auth_api_adv_exec) — o banco da casa como a conta do serviço o terá depois da janela', () => {
  beforeAll(async () => { await root.query(`CREATE TABLE \`${DB}\`.probe_exec (v INT NOT NULL)`) })

  it('grava numa cópia: INSERT, UPDATE e DELETE', async () => {
    await exec.query('INSERT INTO probe_exec VALUES (1), (2)')
    await exec.query('UPDATE probe_exec SET v = 3 WHERE v = 2')
    await exec.query('DELETE FROM probe_exec WHERE v = 1')
    const [rows] = await exec.query<any[]>('SELECT v FROM probe_exec')
    expect(rows).toEqual([{ v: 3 }])
  })
  it('recusa CREATE, DROP, TRUNCATE e TRIGGER', async () => {
    await expectDenied(exec, 'CREATE TABLE probe_exec_2 (v INT)')
    await expectDenied(exec, 'DROP TABLE probe_exec')
    await expectDenied(exec, 'TRUNCATE probe_exec')
    await expectDenied(exec, 'CREATE TRIGGER trg_probe_exec BEFORE INSERT ON probe_exec FOR EACH ROW SET NEW.v = 9')
    await expectDenied(exec, 'ALTER TABLE probe_exec ADD COLUMN w INT')
    await expectDenied(exec, `CREATE DATABASE \`${DB}_x\``)
    const [rows] = await root.query<any[]>('SELECT COUNT(*) AS n FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? AND EVENT_OBJECT_TABLE = ?', [DB, 'probe_exec'])
    expect(Number(rows[0].n)).toBe(0)
  })
})

describe('o carimbo da credencial com @auth_credential_resync = 1 (a lista positiva da 004)', () => {
  beforeAll(async () => {
    await mig.query('SET @auth_credential_resync = 1')
    await mig.query(`INSERT INTO tb_user_credential (tb_user_id, login_email, password_hash, created_at) VALUES (1, 'carimbo@t.com', ?, UTC_TIMESTAMP())`, [MD5])
  })
  afterAll(async () => { await mig.query('SET @auth_credential_resync = NULL') })

  it('a conta de MIGRAÇÃO dispensa o carimbo (INSERT e UPDATE)', async () => {
    expect(await updatedAt(1)).toBeNull()
    await mig.query('UPDATE tb_user_credential SET password_set_at = UTC_TIMESTAMP() WHERE tb_user_id = 1')
    expect(await updatedAt(1)).toBeNull()
  })
  it('a ADMINISTRATIVA com a variável ligada é carimbada', async () => {
    await root.query('SET @auth_credential_resync = 1')
    try {
      await root.query(`UPDATE \`${DB}\`.tb_user_credential SET password_set_at = password_set_at WHERE tb_user_id = 1`)
    } finally { await root.query('SET @auth_credential_resync = NULL') }
    expect(await updatedAt(1)).not.toBeNull()
    await mig.query('UPDATE tb_user_credential SET updated_at = NULL WHERE tb_user_id = 1')
    expect(await updatedAt(1)).toBeNull()
  })
  it('a de TESTE sem DDL com a variável ligada é carimbada', async () => {
    await exec.query('SET @auth_credential_resync = 1')
    try {
      await exec.query('UPDATE tb_user_credential SET password_set_at = password_set_at WHERE tb_user_id = 1')
    } finally { await exec.query('SET @auth_credential_resync = NULL') }
    expect(await updatedAt(1)).not.toBeNull()
  })
})

describe('o fato da janela: só a conta de migração o grava', () => {
  it('a de teste e a administrativa recusadas com o fato NULL; a de migração grava', async () => {
    await expect(exec.query('UPDATE tb_access_write_cutover SET cutover_at = UTC_TIMESTAMP() WHERE id = 1'))
      .rejects.toMatchObject({ errno: 1644, sqlMessage: expect.stringMatching(/so a conta de migracao/) })
    await expect(root.query(`UPDATE \`${DB}\`.tb_access_write_cutover SET cutover_at = UTC_TIMESTAMP() WHERE id = 1`))
      .rejects.toMatchObject({ errno: 1644, sqlMessage: expect.stringMatching(/so a conta de migracao/) })
    const [[before]] = await root.query<any[]>(`SELECT cutover_at FROM \`${DB}\`.tb_access_write_cutover`)
    expect(before.cutover_at).toBeNull()
    await mig.query('UPDATE tb_access_write_cutover SET cutover_at = UTC_TIMESTAMP() WHERE id = 1')
    const [[after]] = await root.query<any[]>(`SELECT cutover_at FROM \`${DB}\`.tb_access_write_cutover`)
    expect(after.cutover_at).not.toBeNull()
  })
})
