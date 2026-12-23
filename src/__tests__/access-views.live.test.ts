import 'dotenv/config'
import mysql, { Connection } from 'mysql2/promise'
import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'
import { installAccessViews, verifyAccessViews, parseAccessViewsArgs, type AccessViewsOptions } from '../ops/access-views'
import { createAccessDb, seedInstitution, seedLink, seedUser, NOW, type AccessDb } from './fixtures/access-views-db'
import { coreReader, CORE_READERS } from './fixtures/core-readers'
import { PRIVILEGE_ID } from '../registry/registry-guard'

/**
 * auth-api:AUTH.E2.P5, mudança 2 (T1 "a vw_user_access publicada pela auth-api é lida viva pelas APIs da instância"; T3 a regra derivada,
 * D-AU29) — o TEXTO da auth-api aplicado em DESCARTÁVEIS (montagem comum) e lido pela conta do serviço com o SQL dos leitores do núcleo
 * (`fiscal-api` afbe0ca, cópia citada em `fixtures/core-readers.ts`). Cada caso de revogação é lido VIVO, sem cache (D-AU8).
 */
jest.setTimeout(120_000)

const P = PRIVILEGE_ID
const SETES = 1, ACME = 7, OTHER = 8
const SUPER = 100, SETES_USER = 101, ADMIN = 130, LIA = 40, GONE = 41, LATE = 42, SYNC = 43
// telas: 10 customers (INSERIR, ALTERAR, VISUALIZAR + 'FATURAR ' com espaço), 11 sales (VISUALIZAR + config viva ⇒ CONFIGURAR derivado),
// 12 products (VISUALIZAR + campo vivo ⇒ derivado), 13 general-configs (VISUALIZAR + CONFIGURAR REGISTRADO + config viva: uma linha só),
// 14 institution-interfaces (delegável: ALTERAR, VISUALIZAR), 15 reports (VISUALIZAR; config EXCLUÍDA ⇒ sem derivado)
const IFACES: [number, string, number[]][] = [
  [10, 'customers', [P.INSERIR, P.ALTERAR, P.VISUALIZAR, P.FATURAR]], [11, 'sales', [P.VISUALIZAR]], [12, 'products', [P.VISUALIZAR]],
  [13, 'general-configs', [P.VISUALIZAR, P.CONFIGURAR]], [14, 'institution-interfaces', [P.ALTERAR, P.VISUALIZAR]], [15, 'reports', [P.VISUALIZAR]],
]
const ACME_LICENSE = [10, 11, 12, 13, 15]

let db: AccessDb
let svc: Connection
let CLI = ''

const iat = (utc: string) => Math.floor(Date.parse(utc.replace(' ', 'T') + 'Z') / 1000)
const lit = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 19).replace('T', ' ')
const q = async (sql: string, params: unknown[]) => (await svc.query<any[]>(sql, params))[0] as any[]

/** O `accessRows` do núcleo, agrupado `chave:VERBO`, ordenado. */
async function access(user: number, inst: number): Promise<string[]> {
  const r = await q(coreReader('accessRows', db.central, CLI), [user, inst])
  return r.map(x => `${x.interfaceKey}:${x.privilege}`).sort()
}
async function session(user: number, inst: number, schema: string, at = '2026-12-13 23:00:00'): Promise<any[]> {
  return q(coreReader('sessionOf', db.central, CLI), [user, inst, schema, lit(iat(at))])
}
const verdict = async (user: number, inst: number, keys: string[], priv: string) =>
  (await q(coreReader('accessVerdict', db.central, CLI), [user, inst, keys, priv])).length > 0

beforeAll(async () => {
  db = await createAccessDb('p5v')
  CLI = db.cli
  const r = db.root
  await seedInstitution(db, SETES, 'setes_adv_p5v_setes', 'Setes')
  await seedInstitution(db, ACME, CLI, 'Acme')
  for (const [id, d] of Object.entries(P)) {
    const name = d === P.FATURAR ? 'FATURAR ' : id                                // verbo com espaço à direita: fora da view
    await r.query(`INSERT INTO ${db.C('tb_privilege')} (id, description, created_at, updated_at, deleted) VALUES (?, ?, ?, ?, 'N')`, [d, name, NOW, NOW])
  }
  for (const [id, key, privs] of IFACES) {
    await r.query(`INSERT INTO ${db.C('tb_interface')} (id, group_default, i18n_key, description, kind, vendor_only, created_at, updated_at, deleted)
      VALUES (?, 'G', ?, ?, 'T', 'N', ?, ?, 'N')`, [id, key, key, NOW, NOW])
    for (const p of privs) {
      await r.query(`INSERT INTO ${db.C('tb_interface_has_privilege')} (tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted)
        VALUES (?, ?, 'S', ?, ?, 'N')`, [id, p, NOW, NOW])
    }
  }
  const cfg = (iface: number, name: string, deleted: 'S' | 'N') => r.query(`INSERT INTO ${db.C('tb_interface_has_config')}
    (tb_interface_id, name, description, kind, default_content, created_at, updated_at, deleted) VALUES (?, ?, ?, 'boolean', '', ?, ?, ?)`, [iface, name, name, NOW, NOW, deleted])
  await cfg(11, 'sale_x', 'N')
  await cfg(13, 'general_x', 'N')
  await cfg(15, 'report_x', 'S')
  await r.query(`INSERT INTO ${db.C('tb_interface_has_field')} (tb_interface_id, field_name, table_name, kind, required, created_at, updated_at, deleted)
    VALUES (12, 'code', 'tb_product', 'String', 'N', ?, ?, 'N')`, [NOW, NOW])
  for (const iface of ACME_LICENSE) {
    await r.query(`INSERT INTO \`${CLI}\`.tb_institution_has_interface (tb_institution_id, tb_interface_id, active, created_at, updated_at, deleted)
      VALUES (?, ?, 'S', ?, ?, 'N')`, [ACME, iface, NOW, NOW])
  }
  for (const u of [SUPER, SETES_USER, ADMIN, LIA, GONE]) await seedUser(db, u)
  await seedUser(db, LATE, { passwordSetAt: '2026-12-13 12:00:00' })
  await seedUser(db, SYNC, { credential: false })                               // ator do sync: sem credencial
  await seedLink(db, SETES, SUPER, 'super')
  await seedLink(db, SETES, SETES_USER, 'user')
  for (const [u, k] of [[ADMIN, 'admin'], [LIA, 'user'], [GONE, 'user'], [LATE, 'user'], [SYNC, 'SYNC']] as const) await seedLink(db, ACME, u, k)
  const grant = (inst: number, user: number, iface: number, priv: number) => r.query(`INSERT INTO \`${CLI}\`.tb_user_has_privilege
    (tb_user_id, tb_institution_id, tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted) VALUES (?, ?, ?, ?, 'S', ?, ?, 'N')`,
    [user, inst, iface, priv, NOW, NOW])
  await grant(ACME, LIA, 10, P.INSERIR)
  await grant(ACME, LIA, 10, P.VISUALIZAR)
  await grant(ACME, LIA, 11, P.CONFIGURAR)                                         // concessão do par DERIVADO
  await grant(ACME, LIA, 15, P.CONFIGURAR)                                         // par que não existe: nunca vale
  await grant(OTHER, LIA, 10, P.ALTERAR)                                           // outra institution do schema (D-GE3)
  await grant(SETES, SETES_USER, 14, P.VISUALIZAR)                                 // delegável marcada pelo Super (D-PV11)
  await grant(SETES, SETES_USER, 10, P.VISUALIZAR)                                 // sem licença da Setes neste schema: não alcança
  await db.applyViews()
  const service = { user: 'auth_api', password: process.env.AUTH_LIVE_SERVICE_PASSWORD ?? '' }
  if (!service.password) throw new Error('AUTH_LIVE_SERVICE_PASSWORD ausente no .env')
  svc = await mysql.createConnection({ host: db.host, port: db.port, ...service, dateStrings: true, charset: 'utf8mb4' })
})

afterAll(async () => {
  await svc?.end()
  await db?.drop()
})

const SUPER_ALL = ['customers:ALTERAR', 'customers:INSERIR', 'customers:VISUALIZAR', 'general-configs:CONFIGURAR', 'general-configs:VISUALIZAR',
  'institution-interfaces:ALTERAR', 'institution-interfaces:VISUALIZAR', 'products:CONFIGURAR', 'products:VISUALIZAR', 'reports:VISUALIZAR',
  'sales:CONFIGURAR', 'sales:VISUALIZAR']
const ADMIN_ALL = SUPER_ALL.filter(k => !k.startsWith('institution-interfaces:'))

describe('mudança 2 — os leitores do núcleo sobre o texto da auth-api', () => {
  it('o super vê todo par que EXISTE (registrado ou derivado); o verbo com espaço à direita fica fora (D-PV53, D-PV62)', async () => {
    expect(await access(SUPER, SETES)).toEqual(SUPER_ALL)
  })
  it('o admin vê tudo da licença, menos a delegável (D-PV11); o par registrado E derivado sai UMA vez', async () => {
    expect(await access(ADMIN, ACME)).toEqual(ADMIN_ALL)
    const r = await q(coreReader('accessRows', db.central, CLI), [ADMIN, ACME])
    expect(r.filter(x => x.interfaceKey === 'general-configs' && x.privilege === 'CONFIGURAR')).toHaveLength(1)
  })
  it('o usuário: só a concessão viva da MESMA institution sobre par existente (D-GE3, D-AU29)', async () => {
    expect(await access(LIA, ACME)).toEqual(['customers:INSERIR', 'customers:VISUALIZAR', 'sales:CONFIGURAR'])
  })
  it('a delegável só para a Setes, pela concessão; sem licença no schema, a Setes não alcança a tela comum', async () => {
    expect(await access(SETES_USER, SETES)).toEqual(['institution-interfaces:VISUALIZAR'])
  })
  it('veredito, alcance, licença e grantedKeys — os outros leitores do núcleo', async () => {
    expect(await verdict(LIA, ACME, ['customers'], 'INSERIR')).toBe(true)
    expect(await verdict(LIA, ACME, ['customers'], 'ALTERAR')).toBe(false)
    expect(await verdict(LIA, ACME, ['reports'], 'CONFIGURAR')).toBe(false)
    expect((await q(coreReader('reachableKeys', db.central, CLI), [LIA, ACME, ['customers', 'institution-interfaces']])).map(x => x.k))
      .toEqual(['customers'])
    expect((await q(coreReader('licensedKeys', db.central, CLI), [ACME, CLI, ['customers', 'institution-interfaces', 'sales']])).map(x => x.k).sort())
      .toEqual(['customers', 'sales'])
    expect((await q(coreReader('grantedKeys', db.central, CLI), [LIA, ACME, ['customers', 'sales'], 'CONFIGURAR'])).map(x => x.k))
      .toEqual(['sales'])
  })
  it('a sessão: vínculo vivo com credencial viva; o perfil e o vendor; sem credencial (ator do sync) não há linha', async () => {
    expect(await session(LIA, ACME, CLI)).toEqual([{ profile: 'user', vendor: 'N' }])
    expect(await session(ADMIN, ACME, CLI)).toEqual([{ profile: 'admin', vendor: 'N' }])
    expect(await session(SUPER, SETES, 'setes_adv_p5v_setes')).toEqual([{ profile: 'super', vendor: 'S' }])
    expect(await session(SYNC, ACME, CLI)).toEqual([])
    expect(await session(LIA, ACME, 'setes_outro')).toEqual([])
  })
  it('a troca de senha: o instante é o da CREDENCIAL — token anterior cai, posterior e igual valem (D-EA7)', async () => {
    expect(await session(LATE, ACME, CLI, '2026-12-13 11:59:59')).toEqual([])
    expect(await session(LATE, ACME, CLI, '2026-12-13 12:00:00')).toHaveLength(1)
    await db.root.query(`UPDATE \`${db.auth}\`.tb_user_credential SET password_set_at = '2026-12-13 23:30:00', updated_at = ? WHERE tb_user_id = ?`, [NOW, LATE])
    expect(await session(LATE, ACME, CLI)).toEqual([])                         // lida VIVA: a troca derruba na hora
  })
})

describe('mudança 2 — revogação na hora (leitura viva, D-UC9, D-AU8)', () => {
  it('credencial excluída ⇒ a sessão some', async () => {
    expect(await session(GONE, ACME, CLI)).toHaveLength(1)
    await db.root.query(`UPDATE \`${db.auth}\`.tb_user_credential SET deleted = 'S', updated_at = ? WHERE tb_user_id = ?`, [NOW, GONE])
    expect(await session(GONE, ACME, CLI)).toEqual([])
    expect(await access(GONE, ACME)).toEqual([])
  })
  it('vínculo inativo ⇒ a sessão e o acesso somem; volta ⇒ voltam', async () => {
    await db.root.query(`UPDATE ${db.C('tb_institution_has_user')} SET active = 'N' WHERE tb_user_id = ?`, [LIA])
    expect(await session(LIA, ACME, CLI)).toEqual([])
    expect(await access(LIA, ACME)).toEqual([])
    await db.root.query(`UPDATE ${db.C('tb_institution_has_user')} SET active = 'S' WHERE tb_user_id = ?`, [LIA])
    expect(await access(LIA, ACME)).toHaveLength(3)
  })
  it('concessão tirada ⇒ some; licença tirada ⇒ some do admin e do usuário, e sai do alcance', async () => {
    await db.root.query(`UPDATE \`${CLI}\`.tb_user_has_privilege SET active = 'N' WHERE tb_user_id = ? AND tb_interface_id = 10 AND tb_privilege_id = ?`, [LIA, P.INSERIR])
    expect(await access(LIA, ACME)).toEqual(['customers:VISUALIZAR', 'sales:CONFIGURAR'])
    await db.root.query(`UPDATE \`${CLI}\`.tb_institution_has_interface SET active = 'N' WHERE tb_institution_id = ? AND tb_interface_id = 10`, [ACME])
    expect(await access(LIA, ACME)).toEqual(['sales:CONFIGURAR'])
    expect((await access(ADMIN, ACME)).some(k => k.startsWith('customers:'))).toBe(false)
    expect(await q(coreReader('reachableKeys', db.central, CLI), [LIA, ACME, ['customers']])).toEqual([])
    await db.root.query(`UPDATE \`${CLI}\`.tb_institution_has_interface SET active = 'S' WHERE tb_institution_id = ? AND tb_interface_id = 10`, [ACME])
    await db.root.query(`UPDATE \`${CLI}\`.tb_user_has_privilege SET active = 'S' WHERE tb_user_id = ? AND tb_interface_id = 10 AND tb_privilege_id = ?`, [LIA, P.INSERIR])
  })
})

describe('mudança 2 — o par CONFIGURAR DERIVADO (D-AU29)', () => {
  const has = async (user: number, k: string) => (await access(user, user === SUPER ? SETES : ACME)).includes(k)
  it('a última config da tela excluída ⇒ o derivado some (admin e a concessão do usuário); um campo vivo ⇒ volta', async () => {
    await db.root.query(`UPDATE ${db.C('tb_interface_has_config')} SET deleted = 'S' WHERE tb_interface_id = 11`)
    expect(await has(ADMIN, 'sales:CONFIGURAR')).toBe(false)
    expect(await has(LIA, 'sales:CONFIGURAR')).toBe(false)                     // a concessão fica gravada, o par não existe
    await db.root.query(`INSERT INTO ${db.C('tb_interface_has_field')} (tb_interface_id, field_name, table_name, kind, required, created_at, updated_at, deleted)
      VALUES (11, 'total', 'tb_sale', 'Float', 'N', ?, ?, 'N')`, [NOW, NOW])
    expect(await has(ADMIN, 'sales:CONFIGURAR')).toBe(true)
    expect(await has(LIA, 'sales:CONFIGURAR')).toBe(true)
  })
  it('a config excluída da tela que tem o par REGISTRADO não tira o par (o que o código exige segue registrado)', async () => {
    await db.root.query(`UPDATE ${db.C('tb_interface_has_config')} SET deleted = 'S' WHERE tb_interface_id = 13`)
    expect(await has(ADMIN, 'general-configs:CONFIGURAR')).toBe(true)
  })
  it('o privilégio CONFIGURAR excluído ⇒ nenhum derivado nem registrado; restaurado ⇒ voltam', async () => {
    await db.root.query(`UPDATE ${db.C('tb_privilege')} SET deleted = 'S' WHERE id = ?`, [P.CONFIGURAR])
    expect((await access(SUPER, SETES)).filter(k => k.endsWith(':CONFIGURAR'))).toEqual([])
    await db.root.query(`UPDATE ${db.C('tb_privilege')} SET deleted = 'N' WHERE id = ?`, [P.CONFIGURAR])
    expect((await access(SUPER, SETES)).filter(k => k.endsWith(':CONFIGURAR'))).toEqual(['general-configs:CONFIGURAR', 'products:CONFIGURAR', 'sales:CONFIGURAR'])
  })
  it('o id 11 com outro nome não deriva (o literal tem cerca de nome e de id)', async () => {
    await db.root.query(`UPDATE ${db.C('tb_privilege')} SET description = 'CONFIGURA' WHERE id = ?`, [P.CONFIGURAR])
    expect((await access(SUPER, SETES)).filter(k => k.startsWith('sales:'))).toEqual(['sales:VISUALIZAR'])
    await db.root.query(`UPDATE ${db.C('tb_privilege')} SET description = 'CONFIGURAR' WHERE id = ?`, [P.CONFIGURAR])
  })
})

describe('mudança 2 — FUNDÍVEL e as collations de conexão (PADROES §11 regra 3)', () => {
  const PARAMS: Record<keyof typeof CORE_READERS, () => unknown[]> = {
    sessionOf: () => [LIA, ACME, CLI, '2026-12-13 23:00:00'],
    accessVerdict: () => [LIA, ACME, ['customers'], 'INSERIR'],
    reachableKeys: () => [LIA, ACME, ['customers']],
    licensedKeys: () => [ACME, CLI, ['customers']],
    grantedKeys: () => [LIA, ACME, ['customers'], 'INSERIR'],
    accessRows: () => [LIA, ACME],
  }
  it.each(Object.keys(CORE_READERS) as (keyof typeof CORE_READERS)[])('EXPLAIN %s: fundido (sem DERIVED/MATERIALIZED/UNION)', async (name) => {
    const plan = await q(`EXPLAIN ${coreReader(name, db.central, CLI)}`, PARAMS[name]())
    expect(plan.length).toBeGreaterThan(0)
    expect(plan.filter(r => r.table !== null).length).toBeGreaterThan(0)          // plano de verdade, não "Impossible WHERE"
    expect(plan.filter(r => /DERIVED|MATERIALIZED|UNION/i.test(String(r.select_type)))).toEqual([])
  })
  it.each(['utf8mb4_general_ci', 'utf8mb4_unicode_ci'])('com a conexão em %s, os leitores dão o mesmo resultado', async (coll) => {
    await svc.query(`SET NAMES utf8mb4 COLLATE ${coll}`)
    try {
      expect(await access(ADMIN, ACME)).toEqual(ADMIN_ALL)
      expect(await verdict(LIA, ACME, ['customers'], 'INSERIR')).toBe(true)
      expect(await verdict(LIA, ACME, ['customers'], 'inserir')).toBe(false)   // o verbo é binário (D-PV53)
      expect(await verdict(LIA, ACME, ['customers'], 'FATURAR')).toBe(false)   // 'FATURAR ' não vale como FATURAR (PAD SPACE)
    } finally { await svc.query('SET NAMES utf8mb4') }
  })
})

describe('mudança 6 — o aplicador do central (scripts/access-views.ts) numa cópia', () => {
  let a: AccessDb
  const def = async (v: string) => String((await a.rows(`SELECT VIEW_DEFINITION AS d FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`, [a.central, v]))[0]?.d ?? '')
  const opts = (argv: string[]) => parseAccessViewsArgs(argv) as AccessViewsOptions
  beforeAll(async () => {
    a = await createAccessDb('p5a')
    // o central de HOJE: a `vw_user_link` e a `vw_interface_catalog` do sql/70 (antes da janela)
    const sql70 = fs.readFileSync('D:/Analise/Gestao2027/sql/70_user_access_central_views.sql', 'utf8')
    for (const v of ['vw_user_link', 'vw_interface_catalog']) {
      const start = sql70.indexOf(`CREATE OR REPLACE SQL SECURITY DEFINER VIEW \`setes_central\`.\`${v}\``)
      if (start < 0) throw new Error(`${v} não achada no sql/70`)
      await a.root.query(sql70.slice(start, sql70.indexOf(';', start)).split('`setes_central`').join(`\`${a.central}\``))
    }
  })
  afterAll(async () => { await a?.drop() })

  it('ENSAIO (o script, sem --vai): imprime o SQL e não escreve — a definição das views fica igual', async () => {
    const before = [await def('vw_user_link'), await def('vw_interface_catalog'), await def('vw_interface_privilege')]
    const out = execFileSync(process.execPath, [path.join('node_modules', 'tsx', 'dist', 'cli.mjs'), 'scripts/access-views.ts',
      '--stage', 'window', '--central', a.central, '--auth', a.auth], { cwd: path.resolve(__dirname, '..', '..'), encoding: 'utf8' })
    expect(out).toContain('-- ENSAIO (nada aplicado; --vai aplica)')
    expect(out).toContain(`VIEW \`${a.central}\`.\`vw_user_link\``)
    expect([await def('vw_user_link'), await def('vw_interface_catalog'), await def('vw_interface_privilege')]).toEqual(before)
    expect(before[2]).toBe('')                                                    // a view do par ainda não existe
  })
  it('additive --vai: cria SÓ a view do par; a vw_user_link segue a do sql/70', async () => {
    const link = await def('vw_user_link')
    expect(await installAccessViews(a.root, opts(['--stage', 'additive', '--central', a.central, '--vai']))).toEqual(['vw_interface_privilege'])
    expect(await verifyAccessViews(a.root, opts(['--stage', 'additive', '--central', a.central]))).toEqual([])
    expect(await def('vw_user_link')).toBe(link)
    expect(link).not.toContain('tb_user_credential')
    expect(await verifyAccessViews(a.root, opts(['--stage', 'window', '--central', a.central, '--auth', a.auth]))).toEqual([])  // colunas iguais
  })
  it('window --vai: o vínculo passa a ler a credencial; a conferência fica em dia', async () => {
    await installAccessViews(a.root, opts(['--stage', 'window', '--central', a.central, '--auth', a.auth, '--vai']))
    expect(await def('vw_user_link')).toContain(`\`${a.auth}\`.\`tb_user_credential\``)
    expect(await verifyAccessViews(a.root, opts(['--stage', 'window', '--central', a.central, '--auth', a.auth]))).toEqual([])
  })
  it('recusa aplicar sem o pré-requisito (additive sem a vw_interface_catalog) e a conferência acusa a view que falta', async () => {
    await a.root.query(`DROP VIEW \`${a.central}\`.vw_interface_privilege`)
    await a.root.query(`DROP VIEW \`${a.central}\`.vw_interface_catalog`)
    await expect(installAccessViews(a.root, opts(['--stage', 'additive', '--central', a.central, '--vai']))).rejects.toThrow('vw_interface_catalog não existe')
    expect(await verifyAccessViews(a.root, opts(['--stage', 'additive', '--central', a.central]))).toEqual([`${a.central}.vw_interface_privilege: a view não existe`])
  })
})
