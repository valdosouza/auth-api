import 'dotenv/config'
import request from 'supertest'
import { createAccessDb, seedInstitution, seedLink, seedUser, NOW, type AccessDb } from './fixtures/access-views-db'
import { PRIVILEGE_ID as P } from '../registry/registry-guard'
import { endPool, setPool } from '../db/connection'
import { testToken } from '../test-setup/test-token'

/**
 * auth-api:AUTH.E2.P5, mudança 4 (T1) — `GET /v1/access` pelo app, sobre a montagem comum (descartáveis, nunca `setes_central` nem
 * `setes_*` reais): o texto da auth-api aplicado, a sessão viva lida pelo pool da casa, o veredito do schema da sessão. A revogação é na hora.
 */
jest.setTimeout(120_000)

let db: AccessDb
let app: any
const savedEnv: Record<string, string | undefined> = {}
const SETES_SCHEMA = 'setes_adv_p5r_setes'

beforeAll(async () => {
  db = await createAccessDb('p5r')
  const r = db.root
  await seedInstitution(db, 1, SETES_SCHEMA, 'Setes')
  await seedInstitution(db, 7, db.cli, 'Acme')
  for (const [name, id] of Object.entries(P)) {
    await r.query(`INSERT INTO ${db.C('tb_privilege')} (id, description, created_at, updated_at, deleted) VALUES (?, ?, ?, ?, 'N')`, [id, name, NOW, NOW])
  }
  for (const [id, key, privs] of [[10, 'customers', [P.INSERIR, P.VISUALIZAR]], [11, 'sales', [P.VISUALIZAR]]] as const) {
    await r.query(`INSERT INTO ${db.C('tb_interface')} (id, group_default, i18n_key, description, kind, vendor_only, created_at, updated_at, deleted)
      VALUES (?, 'G', ?, ?, 'T', 'N', ?, ?, 'N')`, [id, key, key, NOW, NOW])
    for (const p of privs) {
      await r.query(`INSERT INTO ${db.C('tb_interface_has_privilege')} (tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted)
        VALUES (?, ?, 'S', ?, ?, 'N')`, [id, p, NOW, NOW])
    }
  }
  await r.query(`INSERT INTO ${db.C('tb_interface_has_config')} (tb_interface_id, name, description, kind, default_content, created_at, updated_at, deleted)
    VALUES (11, 'sale_x', 'sale_x', 'boolean', '', ?, ?, 'N')`, [NOW, NOW])
  for (const i of [10, 11]) {
    await r.query(`INSERT INTO \`${db.cli}\`.tb_institution_has_interface (tb_institution_id, tb_interface_id, active, created_at, updated_at, deleted)
      VALUES (7, ?, 'S', ?, ?, 'N')`, [i, NOW, NOW])
  }
  for (const u of [100, 130, 40]) await seedUser(db, u)
  await seedLink(db, 1, 100, 'super')
  await seedLink(db, 7, 130, 'admin')
  await seedLink(db, 7, 40, 'user')
  await r.query(`INSERT INTO \`${db.cli}\`.tb_user_has_privilege (tb_user_id, tb_institution_id, tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted)
    VALUES (40, 7, 10, ?, 'S', ?, ?, 'N'), (40, 7, 11, ?, 'S', ?, ?, 'N')`, [P.VISUALIZAR, NOW, NOW, P.CONFIGURAR, NOW, NOW])
  await db.applyViews()
  for (const [k, v] of Object.entries({
    DB_HOST: db.host, DB_PORT: String(db.port), DB_USER: db.admin.user, DB_PASSWORD: db.admin.password, AUTH_DB_NAME: db.auth, AUTH_CENTRAL_DB: db.central, NODE_ENV: 'test',
  })) { savedEnv[k] = process.env[k]; process.env[k] = v }
  setPool(null)
  app = (await import('../app')).createApp({ pool: { query: async () => [[]] } as any })
})

afterAll(async () => {
  await endPool()
  for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  await db?.drop()
})

const get = (institutionId: number, userId: number, schemaName: string) =>
  request(app).get('/v1/access').set('Authorization', `Bearer ${testToken({ institutionId, userId, schemaName })}`)

describe('mudança 4 — GET /v1/access ao vivo', () => {
  it('o usuário: perfil vivo, a concessão sobre par existente (o CONFIGURAR derivado conta)', async () => {
    const res = await get(7, 40, db.cli)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ profile: 'user', vendor: false, isSuper: false, isAdmin: false, interfaces: [
      { interfaceId: 10, interfaceKey: 'customers', privileges: ['VISUALIZAR'] },
      { interfaceId: 11, interfaceKey: 'sales', privileges: ['CONFIGURAR'] },
    ] })
  })
  it('o admin: tudo da licença, verbos na ordem dos ids', async () => {
    const res = await get(7, 130, db.cli)
    expect(res.body).toEqual({ profile: 'admin', vendor: false, isSuper: false, isAdmin: true, interfaces: [
      { interfaceId: 10, interfaceKey: 'customers', privileges: ['INSERIR', 'VISUALIZAR'] },
      { interfaceId: 11, interfaceKey: 'sales', privileges: ['VISUALIZAR', 'CONFIGURAR'] },
    ] })
  })
  it('o super com o schema da sessão sem a view (aqui não existe): o veredito falha FECHADO — 503, nunca lista vazia', async () => {
    const res = await get(1, 100, SETES_SCHEMA)
    expect([res.status, res.body.code]).toEqual([503, 'SESSION_UNAVAILABLE'])
  })
  it('a revogação é na hora: vínculo desligado → 401 SESSION_REVOKED; religado → 200', async () => {
    await db.root.query(`UPDATE ${db.C('tb_institution_has_user')} SET active = 'N' WHERE tb_user_id = 40`)
    const off = await get(7, 40, db.cli)
    expect([off.status, off.body.code]).toEqual([401, 'SESSION_REVOKED'])
    await db.root.query(`UPDATE ${db.C('tb_institution_has_user')} SET active = 'S' WHERE tb_user_id = 40`)
    expect((await get(7, 40, db.cli)).status).toBe(200)
  })
  it('a concessão tirada some da resposta seguinte (sem cache, D-AU8)', async () => {
    await db.root.query(`UPDATE \`${db.cli}\`.tb_user_has_privilege SET active = 'N' WHERE tb_user_id = 40 AND tb_interface_id = 11`)
    const res = await get(7, 40, db.cli)
    expect(res.body.interfaces.map((i: any) => i.interfaceKey)).toEqual(['customers'])
  })
})
