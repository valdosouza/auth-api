import 'dotenv/config'
import crypto from 'crypto'
import mysql, { Connection } from 'mysql2/promise'
import { installAccessFreeze, verifyAccessFreeze, AccessFreezeOptions, FROZEN_TABLES } from '../ops/access-freeze'
import { ensureInterfaceVendorOnly } from './fixtures/interface-vendor-only'

/**
 * auth-api:AUTH.E2.P4, mudança 11 — os GATILHOS DE LISTA POSITIVA ao vivo, no central FALSO `auth_api_adv_p4f_<tag>_central` (a ESTRUTURA
 * das 4 tabelas do `setes_central`; nada lido de lá, nada escrito lá). Três instalações:
 *   (a) lista = `auth_api` + uma conta de migração FICTÍCIA → a conta administrativa é recusada com 1644 em INSERT, UPDATE e DELETE nas 4
 *       tabelas, e a `auth_api` passa; os gatilhos conferidos pelo nome e pelo corpo (o corpo adulterado é pego);
 *   (b) lista = `auth_api` + a conta administrativa no papel de migração → ela passa;
 *   (c) a conta administrativa no papel do SYNC: só no vínculo e só com `kind = 'SYNC'` no NEW e no OLD (a troca de `kind` é recusada); o
 *       registro segue fechado para ela. O ramo com a conta de teste do sync (`auth_api_adv_sync`) é do `grants.live`, depois do "vai".
 */
jest.setTimeout(60_000)

const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
const service = { user: 'auth_api', password: process.env.AUTH_LIVE_SERVICE_PASSWORD ?? '' }
const host = process.env.DB_HOST ?? '127.0.0.1'
const port = Number(process.env.DB_PORT ?? 3306)
const tag = crypto.randomBytes(3).toString('hex')
const CENTRAL = `auth_api_adv_p4f_${tag}_central`
const C = (t: string) => `\`${CENTRAL}\`.\`${t}\``
const NOW = '2026-12-12 10:00:00'

let root: Connection
let svc: Connection
let adminName = ''
const errOf = (p: Promise<unknown>) => p.then(() => null, (e: any) => ({ errno: e?.errno, message: String(e?.sqlMessage ?? e?.message) }))
const FROZEN = { errno: 1644, message: 'AUTH_A2_ACCESS_FROZEN' }

/** INSERT, UPDATE e DELETE de uma linha nova em cada tabela; `id` separa as linhas de cada rodada. */
function dml(id: number): Record<string, [string, unknown[]][]> {
  return {
    tb_privilege: [
      [`INSERT INTO ${C('tb_privilege')} (id, description, created_at, updated_at, deleted) VALUES (?, 'P', ?, ?, 'N')`, [id, NOW, NOW]],
      [`UPDATE ${C('tb_privilege')} SET description = 'Q' WHERE id = ?`, [id]],
      [`DELETE FROM ${C('tb_privilege')} WHERE id = ?`, [id]],
    ],
    tb_interface: [
      [`INSERT INTO ${C('tb_interface')} (id, group_default, i18n_key, description, kind, vendor_only, created_at, updated_at, deleted)
        VALUES (?, 'G', ?, 'I', 'T', 'N', ?, ?, 'N')`, [id, `k${id}`, NOW, NOW]],
      [`UPDATE ${C('tb_interface')} SET description = 'J' WHERE id = ?`, [id]],
      [`DELETE FROM ${C('tb_interface')} WHERE id = ?`, [id]],
    ],
    tb_interface_has_privilege: [
      [`INSERT INTO ${C('tb_interface_has_privilege')} (tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted)
        VALUES (?, 1, 'S', ?, ?, 'N')`, [id, NOW, NOW]],
      [`UPDATE ${C('tb_interface_has_privilege')} SET active = 'N' WHERE tb_interface_id = ?`, [id]],
      [`DELETE FROM ${C('tb_interface_has_privilege')} WHERE tb_interface_id = ?`, [id]],
    ],
    tb_institution_has_user: [
      [`INSERT INTO ${C('tb_institution_has_user')} (tb_institution_id, tb_user_id, kind, active, created_at, updated_at)
        VALUES (7, ?, 'user', 'S', ?, ?)`, [id, NOW, NOW]],
      [`UPDATE ${C('tb_institution_has_user')} SET active = 'N' WHERE tb_user_id = ?`, [id]],
      [`DELETE FROM ${C('tb_institution_has_user')} WHERE tb_user_id = ?`, [id]],
    ],
  }
}
const opts = (o: Partial<AccessFreezeOptions>): AccessFreezeOptions =>
  ({ central: CENTRAL, auth: 'auth_api', migration: 'adv_migr_ficticia', sync: null, apply: true, ...o })

beforeAll(async () => {
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente no .env')
  if (!service.password) throw new Error('AUTH_LIVE_SERVICE_PASSWORD ausente no .env')
  root = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, dateStrings: true, charset: 'utf8mb4' })
  svc = await mysql.createConnection({ host, port, user: service.user, password: service.password, dateStrings: true, charset: 'utf8mb4' })
  const [[me]] = await root.query<any[]>('SELECT USER() AS u')
  adminName = String(me.u).split('@')[0]
  await root.query(`CREATE DATABASE \`${CENTRAL}\` CHARACTER SET utf8mb4`)
  for (const t of FROZEN_TABLES) await root.query(`CREATE TABLE ${C(t)} LIKE \`setes_central\`.\`${t}\``)   // só a ESTRUTURA
  await ensureInterfaceVendorOnly(root, CENTRAL)   // a forma final do script central 89 (auth-api:AUTH.E4.P1)
})

afterAll(async () => {
  await svc?.end()
  if (!/^auth_api_adv_p4f_[0-9a-f]{6}_central$/.test(CENTRAL)) throw new Error(`recusa apagar ${CENTRAL}`)
  await root.query(`DROP DATABASE IF EXISTS \`${CENTRAL}\``)
  await root.end()
})

describe('gatilhos de lista positiva no central falso', () => {
  it('(a) migração FICTÍCIA: a conta administrativa recebe 1644 em INSERT, UPDATE e DELETE nas 4 tabelas; a auth_api passa', async () => {
    await installAccessFreeze(root, opts({}))
    expect(await verifyAccessFreeze(root, opts({}))).toEqual([])
    // a linha que o UPDATE e o DELETE miram existe (entra pela auth_api, que está na lista)
    for (const [t, ops] of Object.entries(dml(501))) await svc.query(ops[0][0], ops[0][1])
    for (const [t, ops] of Object.entries(dml(501))) {
      for (const [sql, params] of ops) expect([t, sql.slice(0, 6), await errOf(root.query(sql, params))]).toEqual([t, sql.slice(0, 6), FROZEN])
    }
    expect(await errOf(root.query(`REPLACE INTO ${C('tb_privilege')} (id, description, created_at, updated_at, deleted) VALUES (501, 'R', ?, ?, 'N')`, [NOW, NOW])))
      .toEqual(FROZEN)
    for (const [t, ops] of Object.entries(dml(501))) {
      for (const [sql, params] of ops.slice(1)) expect([t, sql.slice(0, 6), await errOf(svc.query(sql, params))]).toEqual([t, sql.slice(0, 6), null])
    }
  })

  it('(a) a conferência pega o corpo adulterado, o gatilho ausente e a lista diferente', async () => {
    await root.query(`DROP TRIGGER \`${CENTRAL}\`.tg_auth_a2_tb_interface_bu`)
    await root.query(`CREATE TRIGGER \`${CENTRAL}\`.tg_auth_a2_tb_interface_bu BEFORE UPDATE ON ${C('tb_interface')} FOR EACH ROW BEGIN END`)
    await root.query(`DROP TRIGGER \`${CENTRAL}\`.tg_auth_a2_tb_privilege_bd`)
    expect(await verifyAccessFreeze(root, opts({})))
      .toEqual(['tg_auth_a2_tb_privilege_bd: ausente', 'tg_auth_a2_tb_interface_bu: corpo diverge'])
    await installAccessFreeze(root, opts({}))
    expect(await verifyAccessFreeze(root, opts({}))).toEqual([])
    expect((await verifyAccessFreeze(root, opts({ migration: 'outra_conta' }))).length).toBe(12)
  })

  it('(b) a conta administrativa no papel de migração passa nas 4 tabelas', async () => {
    await installAccessFreeze(root, opts({ migration: adminName }))
    expect(await verifyAccessFreeze(root, opts({ migration: adminName }))).toEqual([])
    for (const [t, ops] of Object.entries(dml(502))) {
      for (const [sql, params] of ops) expect([t, sql.slice(0, 6), await errOf(root.query(sql, params))]).toEqual([t, sql.slice(0, 6), null])
    }
  })

  it('(c) no papel do SYNC: só o vínculo com kind SYNC no NEW e no OLD; a troca de kind e o registro são recusados', async () => {
    await installAccessFreeze(root, opts({ sync: adminName }))
    const ins = (id: number, kind: string) => root.query(`INSERT INTO ${C('tb_institution_has_user')}
      (tb_institution_id, tb_user_id, kind, active, created_at, updated_at) VALUES (7, ?, ?, 'S', ?, ?)`, [id, kind, NOW, NOW])
    expect(await errOf(ins(601, 'SYNC'))).toBeNull()
    expect(await errOf(ins(602, 'user'))).toEqual(FROZEN)
    expect(await errOf(ins(603, 'sync'))).toEqual(FROZEN)    // o kind é comparado em binário
    expect(await errOf(root.query(`UPDATE ${C('tb_institution_has_user')} SET active = 'N' WHERE tb_user_id = 601`))).toBeNull()
    expect(await errOf(root.query(`UPDATE ${C('tb_institution_has_user')} SET kind = 'admin' WHERE tb_user_id = 601`))).toEqual(FROZEN)
    await svc.query(`INSERT INTO ${C('tb_institution_has_user')} (tb_institution_id, tb_user_id, kind, active, created_at, updated_at)
      VALUES (7, 604, 'user', 'S', ?, ?)`, [NOW, NOW])
    expect(await errOf(root.query(`UPDATE ${C('tb_institution_has_user')} SET kind = 'SYNC' WHERE tb_user_id = 604`))).toEqual(FROZEN)
    expect(await errOf(root.query(`DELETE FROM ${C('tb_institution_has_user')} WHERE tb_user_id = 604`))).toEqual(FROZEN)
    expect(await errOf(root.query(`DELETE FROM ${C('tb_institution_has_user')} WHERE tb_user_id = 601`))).toBeNull()
    for (const t of ['tb_privilege', 'tb_interface', 'tb_interface_has_privilege']) {
      const [sql, params] = dml(605)[t][0]
      expect([t, await errOf(root.query(sql, params))]).toEqual([t, FROZEN])
    }
  })
})
