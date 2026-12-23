import 'dotenv/config'
import mysql, { Connection } from 'mysql2/promise'
import * as access from '../access'
import { createAccessDb, seedInstitution, seedLink, seedUser, NOW, type AccessDb } from './fixtures/access-views-db'
import { PRIVILEGE_ID } from '../registry/registry-guard'

/**
 * auth-api:AUTH.E2.P9.T1, mudança 3 da ficha (`D:\Vault\projetos\auth-api\SUBJECT\AUTH\ficha-auth-e2-p9-access-na-auth-api.md` §5-§6): a
 * peça `auth-api/access` sobre DESCARTÁVEIS (montagem comum do P5), lida pela conta do serviço, VIVA a cada pergunta (D-AU8): a revogação
 * vale na chamada seguinte. Um `Queryable` de teste troca, no SQL, `setes_central.` pelo central descartável e os schemas `setes_zz_p9l*`
 * (só valor de dado em `tb_institution.schema_name`, um por estabelecimento — a coluna é única —, nunca schema real) pelo cliente
 * descartável, e RECUSA SQL que ainda cite `setes_`.
 */
jest.setTimeout(120_000)

const P = PRIVILEGE_ID
const SETES = 1, ACME = 7, BETA = 9, GAMMA = 12
/** O schema de cada estabelecimento (só dado: o SQL o troca pelo cliente descartável). */
const SCHEMA: Record<number, string> = { [SETES]: 'setes_zz_p9l_setes', [ACME]: 'setes_zz_p9l', [BETA]: 'setes_zz_p9l_beta', [GAMMA]: 'setes_zz_p9l_gamma' }
const SUPER = 100, ADMIN = 130, GONE = 41, LATE = 42, BOB = 44
const IFACES: [number, string, number[]][] = [
  [10, 'customers', [P.INSERIR, P.ALTERAR, P.VISUALIZAR]], [11, 'sales', [P.VISUALIZAR]], [15, 'reports', [P.VISUALIZAR]],
]

let db: AccessDb
let svc: Connection
const refused: string[] = []

/** O `Queryable` da peça sobre as descartáveis: os nomes trocados; SQL que ainda cite `setes_` é recusado (e anotado). */
const live = {
  async query(sql: string, values?: unknown): Promise<[any, any]> {
    const real = sql.split('setes_central.').join(`\`${db.central}\`.`).replace(/`setes_zz_p9l(?:_[a-z]+)?`/g, `\`${db.cli}\``)
    if (/setes_/.test(real)) {
      refused.push(real)
      throw new Error(`SQL ainda cita setes_: ${real}`)
    }
    return svc.query(real, values as any) as Promise<[any, any]>
  },
}

const who = (userId: number, institutionId: number) => ({ userId, institutionId, schemaName: SCHEMA[institutionId] })
const iat = (utc: string) => Math.floor(Date.parse(utc.replace(' ', 'T') + 'Z') / 1000)
const AT = iat('2026-12-14 12:00:00')

beforeAll(async () => {
  db = await createAccessDb('p9l')
  const r = db.root
  for (const [inst, name] of [[SETES, 'Setes'], [ACME, 'Acme'], [BETA, 'Beta'], [GAMMA, 'Gamma']] as const) await seedInstitution(db, inst, SCHEMA[inst], name)
  for (const [name, id] of Object.entries(P)) {
    await r.query(`INSERT INTO ${db.C('tb_privilege')} (id, description, created_at, updated_at, deleted) VALUES (?, ?, ?, ?, 'N')`, [id, name, NOW, NOW])
  }
  for (const [id, key, privs] of IFACES) {
    await r.query(`INSERT INTO ${db.C('tb_interface')} (id, group_default, i18n_key, description, kind, vendor_only, created_at, updated_at, deleted)
      VALUES (?, 'G', ?, ?, 'T', 'N', ?, ?, 'N')`, [id, key, key, NOW, NOW])
    for (const p of privs) {
      await r.query(`INSERT INTO ${db.C('tb_interface_has_privilege')} (tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted)
        VALUES (?, ?, 'S', ?, ?, 'N')`, [id, p, NOW, NOW])
    }
  }
  const license = (inst: number, iface: number) => r.query(`INSERT INTO \`${db.cli}\`.tb_institution_has_interface
    (tb_institution_id, tb_interface_id, active, created_at, updated_at, deleted) VALUES (?, ?, 'S', ?, ?, 'N')`, [inst, iface, NOW, NOW])
  for (const iface of [10, 11]) { await license(BETA, iface); await license(GAMMA, iface) }
  for (const u of [SUPER, ADMIN, GONE, BOB]) await seedUser(db, u)
  await seedUser(db, LATE, { passwordSetAt: '2026-12-13 12:00:00' })
  await seedLink(db, SETES, SUPER, 'super')
  await seedLink(db, ACME, ADMIN, 'admin')
  await seedLink(db, ACME, GONE, 'user')
  await seedLink(db, ACME, LATE, 'user')
  await seedLink(db, BETA, BOB, 'user')
  await r.query(`INSERT INTO \`${db.cli}\`.tb_user_has_privilege
    (tb_user_id, tb_institution_id, tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted) VALUES (?, ?, 10, ?, 'S', ?, ?, 'N')`,
    [BOB, BETA, P.INSERIR, NOW, NOW])
  await db.applyViews()
  const service = { user: 'auth_api', password: process.env.AUTH_LIVE_SERVICE_PASSWORD ?? '' }
  if (!service.password) throw new Error('AUTH_LIVE_SERVICE_PASSWORD ausente no .env')
  svc = await mysql.createConnection({ host: db.host, port: db.port, ...service, dateStrings: true, charset: 'utf8mb4' })
})

afterEach(() => {
  expect(refused).toEqual([])
})

afterAll(async () => {
  await svc?.end()
  const host = db?.host, port = db?.port
  await db?.drop()                                                             // fecha a `root`
  // conexão NOVA: nenhuma descartável desta suíte sobrou
  const check = await mysql.createConnection({
    host: host ?? process.env.DB_HOST ?? '127.0.0.1', port: port ?? Number(process.env.DB_PORT ?? 3306),
    user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '',
  })
  try {
    const [left] = await check.query<any[]>(`SHOW DATABASES LIKE 'auth_api_adv\\_p9l%'`)
    expect(left).toEqual([])
  } finally {
    await check.end()
  }
})

describe('a sessão viva (D-UC9, D-AU3) e a D-EA7', () => {
  it('os três perfis e a Setes, da view viva', async () => {
    expect(await access.sessionOf(live, who(SUPER, SETES), AT)).toEqual({ ...who(SUPER, SETES), profile: 'super', vendor: true })
    expect(await access.sessionOf(live, who(ADMIN, ACME), AT)).toEqual({ ...who(ADMIN, ACME), profile: 'admin', vendor: false })
    expect(await access.sessionOf(live, who(GONE, ACME), AT)).toEqual({ ...who(GONE, ACME), profile: 'user', vendor: false })
  })

  it('vínculo inativado → null na chamada SEGUINTE e o liveIdentity dá 401 SESSION_REVOKED (sem cache)', async () => {
    expect(await access.liveIdentity(live, { ...who(GONE, ACME), role: 'admin' }, AT)).toEqual({ ...who(GONE, ACME), role: 'user' })
    await db.root.query(`UPDATE ${db.C('tb_institution_has_user')} SET active = 'N' WHERE tb_user_id = ? AND tb_institution_id = ?`, [GONE, ACME])
    expect(await access.sessionOf(live, who(GONE, ACME), AT)).toBeNull()
    const err = await access.liveIdentity(live, { ...who(GONE, ACME), role: 'admin' }, AT).catch(e => e)
    expect([err.name, err.statusCode, err.code]).toEqual(['HttpError', 401, 'SESSION_REVOKED'])
  })

  it('D-EA7: iat antes da senha não vale; iat = instante da senha VALE; depois vale', async () => {
    expect(await access.sessionOf(live, who(LATE, ACME), iat('2026-12-13 11:59:59'))).toBeNull()
    expect(await access.sessionOf(live, who(LATE, ACME), iat('2026-12-13 12:00:00'))).toEqual({ ...who(LATE, ACME), profile: 'user', vendor: false })
    expect(await access.sessionOf(live, who(LATE, ACME), iat('2026-12-13 12:00:01'))).toEqual({ ...who(LATE, ACME), profile: 'user', vendor: false })
  })
})

describe('o veredito lido vivo: concessão e licença revogadas valem na hora', () => {
  it('ok → concessão retirada → no-privilege → licença cortada → not-contracted; alcance, concessão e menu acompanham', async () => {
    const bob = who(BOB, BETA)
    expect(await access.accessVerdict(live, bob, ['customers'], 'INSERIR')).toBe('ok')
    expect(await access.accessVerdict(live, bob, ['customers'], 'ALTERAR')).toBe('no-privilege')
    expect(await access.reachableKeys(live, bob, ['reports', 'customers', 'sales'])).toEqual(['customers', 'sales'])
    expect(await access.grantedKeys(live, bob, ['sales', 'customers'], 'INSERIR')).toEqual(['customers'])
    expect(await access.accessRows(live, bob)).toEqual([{ interfaceId: 10, interfaceKey: 'customers', privilege: 'INSERIR' }])

    await db.root.query(`UPDATE \`${db.cli}\`.tb_user_has_privilege SET active = 'N' WHERE tb_user_id = ? AND tb_institution_id = ?`, [BOB, BETA])
    expect(await access.accessVerdict(live, bob, ['customers'], 'INSERIR')).toBe('no-privilege')
    expect(await access.grantedKeys(live, bob, ['customers'], 'INSERIR')).toEqual([])
    expect(await access.accessRows(live, bob)).toEqual([])

    await db.root.query(`UPDATE \`${db.cli}\`.tb_institution_has_interface SET active = 'N' WHERE tb_institution_id = ? AND tb_interface_id = 10`, [BETA])
    expect(await access.accessVerdict(live, bob, ['customers'], 'INSERIR')).toBe('not-contracted')
    expect(await access.reachableKeys(live, bob, ['customers', 'sales'])).toEqual(['sales'])
  })

  it('licensedKeys sem usuário: os ramos contratados na ordem pedida; estabelecimento inativado → vazio', async () => {
    const gamma = { institutionId: GAMMA, schemaName: SCHEMA[GAMMA] }
    expect(await access.licensedKeys(live, gamma, ['sales', 'reports', 'customers'])).toEqual(['sales', 'customers'])
    await db.root.query(`UPDATE ${db.C('tb_institution')} SET active = 'N' WHERE id = ?`, [GAMMA])
    expect(await access.licensedKeys(live, gamma, ['sales', 'customers'])).toEqual([])
  })

  it('assertSessionViewReadable: a vw_user_link responde pela conta do serviço', async () => {
    expect(await access.assertSessionViewReadable(live)).toBe('ok')
  })
})
