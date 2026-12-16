import 'dotenv/config'
import fs from 'fs'
import os from 'os'
import path from 'path'
import mysql, { Connection } from 'mysql2/promise'
import { STRICT_SESSION_SQL } from 'setes-db/session'
import { createAccessDb, seedInstitution, NOW, type AccessDb } from './fixtures/access-views-db'
import {
  runWindowAct, accountSql, serviceHouseGrant, ownerWindowGrants, grantSignature, parseGrants, PRODUCTION_ACCOUNTS, TENANT_FREEZE_TRIGGERS,
  TENANT_WRITE_TABLES, type Account, type WindowAccounts, type WindowActOptions, type WindowConnections,
} from '../ops/window-act'
import { FROZEN_TRIGGERS } from '../ops/access-freeze'
import { STAGE_VIEWS } from '../ops/access-views'
import { TENANT_WRITER_PROCEDURES } from '../ops/tenant-writers'
import { CHILD_TABLES } from '../migration/credentials'
import { PRIVILEGE_ID } from '../registry/registry-guard'
import { STRUCTURAL_INTERFACE_KEYS } from '../license/license'
import { migrationConnection, migrationEnv } from '../test-setup/live-accounts'
import { boot } from '../boot'

/**
 * auth-api:AUTH.E2.P7.T10 (ficha §6 item 7) — o ATO DA JANELA ao vivo, em GÊMEOS DESCARTÁVEIS (nunca `setes_central`, `auth_api` nem
 * `setes_*` reais): o central falso, a casa (pelas migrations 001–005) e três clientes (`_cli` e `_cl2` vivos, com os seis gatilhos da
 * 091 pelo nome; `_cl3` inativo, sem eles). As contas: a do serviço, a de migração, a conta-dona e a do setes-api são as do dev; a
 * ADMINISTRATIVA faz o papel da migração da casa e da dona das views (molde `access-freeze.live.test.ts:109`) e a `auth_api_adv_sync` o
 * do sync. Prova: o ensaio não grava nada; sem um gatilho, sem uma permissão ou com um schema sem a tabela o ato recusa e o fato fica
 * NULL; o ato inteiro passa e grava o fato por último; depois dele, recusa; o boot então concede as estruturais aos vivos.
 * Os GRANT que o ato dá às contas do dev nos nomes destes gêmeos são retirados no fim (só as linhas com os nomes exatos dos gêmeos).
 */
jest.setTimeout(180_000)

let db: AccessDb
let CL2 = '', CL3 = ''
let admin: Account
let accounts: WindowAccounts
let conns: WindowConnections
let sm: Connection
let tmp = ''
let opts: (o?: Partial<WindowActOptions>) => WindowActOptions
const P = PRIVILEGE_ID
const SALES = 40
const GENERAL = STRUCTURAL_INTERFACE_KEYS.indexOf('general-configs') + 1   // a general-configs é estrutural

async function addFreezeTriggers(schema: string, tables: readonly string[] = TENANT_WRITE_TABLES): Promise<void> {
  for (const t of tables) {
    for (const [e, ev] of [['bi', 'INSERT'], ['bu', 'UPDATE'], ['bd', 'DELETE']]) {
      await db.root.query(`CREATE TRIGGER \`${schema}\`.\`tg_auth_a2_${t}_${e}\` BEFORE ${ev} ON \`${schema}\`.\`${t}\` FOR EACH ROW BEGIN END`)
    }
  }
}
const fact = async () => (await db.rows(`SELECT cutover_at AS f FROM \`${db.auth}\`.tb_access_write_cutover WHERE id = 1`))[0].f
async function showGrants(a: Account): Promise<string[]> {
  return (await db.rows(`SHOW GRANTS FOR ${accountSql(a)}`)).map(r => String(Object.values(r)[0])).sort()
}

/** O retrato do banco: linhas por tabela, gatilhos, rotinas e views de cada gêmeo, e os GRANT das contas do ato. */
async function snapshot(): Promise<unknown> {
  const out: Record<string, unknown> = {}
  for (const s of [db.central, db.auth, db.cli, CL2, CL3]) {
    const tables = await db.rows(`SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY 1`, [s])
    for (const { t } of tables) out[`${s}.${t}`] = Number((await db.rows(`SELECT COUNT(*) AS n FROM \`${s}\`.\`${t}\``))[0].n)
    out[`${s}:triggers`] = (await db.rows(`SHOW TRIGGERS FROM \`${s}\``)).map(r => String(r.Trigger)).sort()
    out[`${s}:routines`] = (await db.rows('SELECT ROUTINE_NAME AS r FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? ORDER BY 1', [s])).map(r => r.r)
    out[`${s}:views`] = (await db.rows('SELECT TABLE_NAME AS v FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ? ORDER BY 1', [s])).map(r => r.v)
  }
  for (const a of [accounts.service, accounts.owner, accounts.migration]) out[accountSql(a)] = await showGrants(a)
  out.pairs = await db.rows(`SELECT tb_interface_id, tb_privilege_id, deleted FROM ${db.C('tb_interface_has_privilege')} ORDER BY 1, 2`)
  return out
}

beforeAll(async () => {
  db = await createAccessDb('p7w')
  CL2 = `${db.auth}_cl2`
  CL3 = `${db.auth}_cl3`
  const r = db.root
  const [[me]] = await r.query<any[]>('SELECT CURRENT_USER() AS u')
  const [user, host] = String(me.u).split('@')
  admin = { user, host }
  // o central falso ganha as tabelas que o ato da credencial lê
  for (const t of ['tb_mailing', 'tb_entity_has_mailing', ...CHILD_TABLES]) {
    await r.query(`CREATE TABLE IF NOT EXISTS ${db.C(t)} LIKE \`setes_central\`.\`${t}\``)
  }
  // os clientes: _cli (da montagem) e _cl2 vivos, com os seis gatilhos da 091; _cl3 inativo, sem eles
  for (const s of [CL2, CL3]) {
    await r.query(`CREATE DATABASE \`${s}\` CHARACTER SET utf8mb4`)
    for (const t of TENANT_WRITE_TABLES) await r.query(`CREATE TABLE \`${s}\`.\`${t}\` LIKE \`setes_setes\`.\`${t}\``)
  }
  await addFreezeTriggers(db.cli)
  await addFreezeTriggers(CL2)
  await seedInstitution(db, 7, db.cli, 'Acme')
  await seedInstitution(db, 8, CL2, 'Beta')
  await r.query(`INSERT INTO ${db.C('tb_institution')} (id, schema_name, source_kind, active, deleted) VALUES (9, ?, 'W', 'N', 'N')`, [CL3])
  // o registro: os privilégios, as estruturais, a tela com o CONFIGURAR DERIVADO (config viva, a declaração não o exige) e a general-configs
  for (const [name, id] of Object.entries(P)) {
    await r.query(`INSERT INTO ${db.C('tb_privilege')} (id, description, created_at, updated_at, deleted) VALUES (?, ?, ?, ?, 'N')`, [id, name, NOW, NOW])
  }
  expect(GENERAL).toBeGreaterThan(0)
  const ifaces: [number, string, number[]][] = [
    ...STRUCTURAL_INTERFACE_KEYS.map((k, i) => [i + 1, k, k === 'general-configs' ? [P.VISUALIZAR, P.CONFIGURAR] : [P.VISUALIZAR]] as [number, string, number[]]),
    [SALES, 'adv-p7w-vendas', [P.VISUALIZAR, P.CONFIGURAR]],
  ]
  for (const [id, key, privs] of ifaces) {
    await r.query(`INSERT INTO ${db.C('tb_interface')} (id, group_default, i18n_key, description, kind, created_at, updated_at, deleted)
      VALUES (?, 'G', ?, ?, 'T', ?, ?, 'N')`, [id, key, key, NOW, NOW])
    for (const p of privs) {
      await r.query(`INSERT INTO ${db.C('tb_interface_has_privilege')} (tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted)
        VALUES (?, ?, 'S', ?, ?, 'N')`, [id, p, NOW, NOW])
    }
  }
  for (const iface of [SALES, GENERAL]) {
    await r.query(`INSERT INTO ${db.C('tb_interface_has_config')} (tb_interface_id, name, description, kind, created_at, updated_at, deleted)
      VALUES (?, ?, ?, 'boolean', ?, ?, 'N')`, [iface, `cfg_${iface}`, `cfg_${iface}`, NOW, NOW])
  }
  // duas contas com senha e e-mail de login (o ato da credencial as copia) e uma falha de login (a filha, com o registro da 005)
  for (const [id, mail, email] of [[51, 61, 'um@p7w.test'], [52, 62, 'dois@p7w.test']] as const) {
    await r.query(`INSERT INTO ${db.C('tb_entity')} (id, name_company, nick_trade, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, [id, `U${id}`, `U${id}`, NOW, NOW])
    await r.query(`INSERT INTO ${db.C('tb_user')} (id, password, password_set_at, password_author_role, active, created_at, updated_at, deleted)
      VALUES (?, 'E10ADC3949BA59ABBE56E057F20F883E', '2026-12-10 08:00:00', 'T', 'S', ?, ?, 'N')`, [id, NOW, NOW])
    await r.query(`INSERT INTO ${db.C('tb_mailing')} (id, email, created_at, updated_at) VALUES (?, ?, ?, ?)`, [mail, email, NOW, NOW])
    await r.query(`INSERT INTO ${db.C('tb_entity_has_mailing')} (tb_entity_id, tb_mailing_id, tb_mailing_group_id, created_at, updated_at)
      VALUES (?, ?, 2, ?, ?)`, [id, mail, NOW, NOW])
  }
  await r.query(`INSERT INTO ${db.C('tb_user_login_failure')} (tb_user_id, seq, created_at, updated_at) VALUES (51, 1, ?, ?)`, [NOW, NOW])
  // a conta do serviço com ALL na casa, como no dev antes da janela: a (b) faz o REVOKE + GRANT
  await r.query(`GRANT ALL PRIVILEGES ON \`${db.auth}\`.* TO ${accountSql(PRODUCTION_ACCOUNTS.service)}`)

  accounts = {
    ...PRODUCTION_ACCOUNTS, viewDefiner: admin, setesMigration: admin, setesSync: { user: 'auth_api_adv_sync', host: '%' },
  }
  sm = await mysql.createConnection({ host: db.host, port: db.port, user: db.admin.user, password: db.admin.password, dateStrings: true })
  const am = await migrationConnection()
  await am.query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ')
  await am.query(STRICT_SESSION_SQL)
  conns = { admin: db.root, setesMigration: sm, authMigration: am }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-p7w-'))
  const dump = path.join(tmp, 'auth_api.sql')
  const migs = (await db.rows(`SELECT project, version, name FROM \`${db.auth}\`.\`_migrations\` ORDER BY version`))
    .map(m => `('${m.project}','${m.version}','${m.name}','${NOW}')`).join(',')
  fs.writeFileSync(dump, `INSERT INTO \`_migrations\` VALUES ${migs};\n`)
  const retrato = path.join(tmp, 'retrato.txt')
  fs.writeFileSync(retrato, (await showGrants(PRODUCTION_ACCOUNTS.service)).join('\n'))
  opts = (o = {}) => ({ central: db.central, auth: db.auth, dump, retrato, setesApiStopped: true, apply: false, production: false, accounts, ...o })
})

afterAll(async () => {
  // as linhas de GRANT com os nomes EXATOS dos gêmeos, dadas às contas do dev pelo ato e pela montagem, saem
  const twins = [db.central, db.auth, db.cli, CL2, CL3]
  for (const a of [PRODUCTION_ACCOUNTS.service, PRODUCTION_ACCOUNTS.owner]) {
    for (const g of await showGrants(a).catch(() => [] as string[])) {
      if (!twins.some(t => g.includes(`\`${t}\``))) continue
      const m = /^GRANT (.+) ON (\S+) TO /.exec(g)
      if (m) await db.root.query(`REVOKE ${m[1]} ON ${m[2]} FROM ${accountSql(a)}`)
    }
  }
  await conns?.authMigration.end()
  await sm?.end()
  for (const s of [CL2, CL3]) {
    if (!/^auth_api_adv_p7w_[0-9a-f]{6}_cl[23]$/.test(s)) throw new Error(`recusa apagar ${s}`)
    await db.root.query(`DROP DATABASE IF EXISTS \`${s}\``)
  }
  await db.drop()
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true })
})

describe('o ensaio (padrão)', () => {
  it('não grava nada (linhas, gatilhos, rotinas, views e GRANT iguais); lista o par derivado e avisa o cliente inativo', async () => {
    const before = await snapshot()
    const rep = await runWindowAct(conns, opts())
    expect(rep.problems).toEqual([])
    expect(rep.factWritten).toBe(false)
    expect(rep.configurePairs).toEqual(['adv-p7w-vendas × CONFIGURAR'])
    expect(rep.warnings).toEqual([expect.stringMatching(new RegExp(`^${CL3} \\(inativo\\): sem 6 gatilho`))])
    expect(rep.credentials).toMatchObject({ credentials: { inserted: 2 }, committed: false })
    expect(rep.steps).toHaveLength(9)
    expect(await snapshot()).toEqual(before)
    expect(await fact()).toBeNull()
  })
})

describe('as recusas: o fato fica NULL', () => {
  it('sem um gatilho da 091 num cliente vivo', async () => {
    await db.root.query(`DROP TRIGGER \`${CL2}\`.\`tg_auth_a2_tb_user_has_privilege_bd\``)
    try {
      const rep = await runWindowAct(conns, opts({ apply: true }))
      expect(rep.problems).toEqual([`(a): ${CL2}: sem tg_auth_a2_tb_user_has_privilege_bd (a 091 do setes-api)`])
      expect(rep.factWritten).toBe(false)
    } finally {
      await db.root.query(`CREATE TRIGGER \`${CL2}\`.\`tg_auth_a2_tb_user_has_privilege_bd\` BEFORE DELETE ON \`${CL2}\`.\`tb_user_has_privilege\` FOR EACH ROW BEGIN END`)
    }
    expect(await fact()).toBeNull()
  })

  it('sem uma permissão: a migração da casa sem TRIGGER no central nem UPDATE no registro', async () => {
    const exec = { user: 'auth_api_adv_exec', host: '%' }
    const rep = await runWindowAct(conns, opts({ apply: true, accounts: { ...accounts, setesMigration: exec } }))
    expect(rep.problems).toEqual([
      `(a): ${accountSql(exec)} sem TRIGGER no ${db.central} (os gatilhos do central)`,
      `(a): ${accountSql(exec)} sem UPDATE no registro do ${db.central}`,
    ])
    expect(await fact()).toBeNull()
  })

  it('um cliente vivo sem a tabela das concessões (e sem o setes-api parado confirmado)', async () => {
    await db.root.query(`DROP TABLE \`${CL2}\`.\`tb_user_has_privilege\``)
    try {
      const rep = await runWindowAct(conns, opts({ apply: true, setesApiStopped: false }))
      expect(rep.problems).toEqual([
        '(a): falta --confirmo-setes-api-parado: o ato só corre com o setes-api parado',
        `(a): ${CL2}: sem tg_auth_a2_tb_user_has_privilege_bi, tg_auth_a2_tb_user_has_privilege_bu, tg_auth_a2_tb_user_has_privilege_bd (a 091 do setes-api)`,
      ])
    } finally {
      await db.root.query(`CREATE TABLE \`${CL2}\`.\`tb_user_has_privilege\` LIKE \`setes_setes\`.\`tb_user_has_privilege\``)
      await addFreezeTriggers(CL2, ['tb_user_has_privilege'])
    }
    expect(await fact()).toBeNull()
  })
})

describe('o ato (--vai)', () => {
  it('passa inteiro e grava o fato por último', async () => {
    const rep = await runWindowAct(conns, opts({ apply: true }))
    expect(rep.problems).toEqual([])
    expect(rep.factWritten).toBe(true)
    expect(rep.steps.map(s => s.slice(0, 3))).toEqual(['(a)', '(b)', '(c)', '(d)', '(e)', '(f)', '(g)', '(h)', '(i)'])
    expect(await fact()).not.toBeNull()
    // (b) a conta do serviço sem o ALL na casa; a conta-dona com o fato e o validador
    const house = (lines: string[], objects: string[]) => grantSignature(parseGrants(lines), o => objects.includes(o))
    expect(house(await showGrants(accounts.service), [`\`${db.auth}\`.*`])).toEqual(house([serviceHouseGrant(db.auth)], [`\`${db.auth}\`.*`]))
    const ownerObjects = [`\`${db.auth}\`.*`, `\`${db.auth}\`.\`tb_access_write_cutover\``]
    expect(house(await showGrants(accounts.owner), ownerObjects)).toEqual(house(ownerWindowGrants(db.auth), ownerObjects))
    // (c) as procedures com a conta-dona de DEFINER
    expect(await db.rows(`SELECT ROUTINE_NAME AS n, DEFINER AS d FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? ORDER BY 1`, [db.auth]))
      .toEqual([...TENANT_WRITER_PROCEDURES].sort().map(n => ({ n, d: 'auth_api_tenant_writer@localhost' })))
    // (d) os doze gatilhos do central; (e) as três views com a dona de DEFINER
    expect((await db.rows(`SHOW TRIGGERS FROM \`${db.central}\``)).map(t => String(t.Trigger)).sort()).toEqual([...FROZEN_TRIGGERS].sort())
    expect(await db.rows('SELECT TABLE_NAME AS v, DEFINER AS d FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ? ORDER BY 1', [db.central]))
      .toEqual([...STAGE_VIEWS.window].sort().map(v => ({ v, d: `${admin.user}@${admin.host}` })))
    // (f) as credenciais e a filha, com o registro da 005
    expect(rep.credentials).toMatchObject({ credentials: { inserted: 2 }, committed: true })
    expect(Number((await db.rows(`SELECT COUNT(*) AS n FROM \`${db.auth}\`.tb_credential_act_child_copy`))[0].n)).toBe(1)
    // (g) o par derivado sai; o CONFIGURAR da general-configs fica
    expect(await db.rows(`SELECT tb_interface_id AS i, deleted AS d FROM ${db.C('tb_interface_has_privilege')} WHERE tb_privilege_id = ? ORDER BY 1`,
      [P.CONFIGURAR])).toEqual([{ i: GENERAL, d: 'N' }, { i: SALES, d: 'S' }])
  })

  it('depois do fato, o ato recusa (já correu)', async () => {
    const rep = await runWindowAct(conns, opts())
    expect(rep.problems).toEqual([expect.stringMatching(/^\(a\): o fato da janela já foi gravado \(/)])
  })

  it('o boot depois concede as estruturais a cada estabelecimento vivo (o inativo fica de fora)', async () => {
    const saved = process.env.AUTH_CENTRAL_DB
    process.env.AUTH_CENTRAL_DB = db.central
    try {
      const { pool } = await boot({ DB_HOST: db.host, DB_PORT: String(db.port), DB_USER: db.admin.user, DB_PASSWORD: db.admin.password,
        AUTH_DB_NAME: db.auth, AUTH_CENTRAL_DB: db.central, NODE_ENV: 'test', ...migrationEnv() })
      await pool.end()
    } finally {
      if (saved === undefined) delete process.env.AUTH_CENTRAL_DB
      else process.env.AUTH_CENTRAL_DB = saved
    }
    const ids = STRUCTURAL_INTERFACE_KEYS.map((_, i) => i + 1)
    for (const [schema, inst] of [[db.cli, 7], [CL2, 8]] as const) {
      const got = await db.rows(`SELECT tb_interface_id AS i FROM \`${schema}\`.tb_institution_has_interface WHERE tb_institution_id = ? AND active = 'S' ORDER BY 1`, [inst])
      expect([schema, got.map(g => Number(g.i))]).toEqual([schema, ids])
    }
    expect(Number((await db.rows(`SELECT COUNT(*) AS n FROM \`${CL3}\`.tb_institution_has_interface`))[0].n)).toBe(0)
  })
})

describe('a lista dos seis gatilhos que o ato confere', () => {
  it('é a que a montagem cria (a cerca contra a 091 da irmã é `src/fence/window-act-triggers.fence.test.ts`)', async () => {
    const got = (await db.rows(`SHOW TRIGGERS FROM \`${db.cli}\``)).map(t => String(t.Trigger)).sort()
    expect(got).toEqual([...TENANT_FREEZE_TRIGGERS].sort())
  })
})
