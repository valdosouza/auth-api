import 'dotenv/config'
import crypto from 'crypto'
import mysql, { Connection } from 'mysql2/promise'
import { loadRegistryDeclaration } from '../registry/declaration'
import { readCatalogFacts, registryCatalogProblems, problemCount } from '../registry/registry-catalog'
import { PRIVILEGE_ID, CONFIGURE_RULE_KEYS, registryRequires, canonicalKey } from '../registry/registry-guard'
import { ensureInterfaceVendorOnly } from './fixtures/interface-vendor-only'

/**
 * auth-api:AUTH.E2.P6, mudança 7 — a conferência do catálogo AO VIVO, em DESCARTÁVEL (nunca `setes_central` real): central falso
 * `auth_api_adv_p6c_<tag>_central` com a ESTRUTURA das tabelas do catálogo (`CREATE TABLE … LIKE`, nenhuma linha lida de lá), montado da
 * declaração da auth-api (exigidos ∪ VISUALIZAR nas telas ∪ general-configs ∪ reservados). Prova: as leituras reais (`readCatalogFacts`)
 * dão zero problema; par a menos, par a mais, reservado fora e verbo renomeado reprovam, cada um na sua classe.
 */
jest.setTimeout(60_000)

const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
const host = process.env.DB_HOST ?? '127.0.0.1'
const port = Number(process.env.DB_PORT ?? 3306)
const tag = crypto.randomBytes(3).toString('hex')
const CENTRAL = `auth_api_adv_p6c_${tag}_central`
const TABLES = ['tb_interface', 'tb_privilege', 'tb_interface_has_privilege', 'tb_interface_has_config', 'tb_interface_has_field']
const DECL = loadRegistryDeclaration()
const NOW = '2026-12-13 10:00:00'

let root: Connection
let savedCentral: string | undefined
const C = (t: string): string => `\`${CENTRAL}\`.\`${t}\``
const ids = new Map<string, number>()

beforeAll(async () => {
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente no .env')
  root = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, dateStrings: true, charset: 'utf8mb4' })
  await root.query(`CREATE DATABASE \`${CENTRAL}\` CHARACTER SET utf8mb4`)
  for (const t of TABLES) await root.query(`CREATE TABLE ${C(t)} LIKE \`setes_central\`.\`${t}\``)   // só a ESTRUTURA
  await ensureInterfaceVendorOnly(root, CENTRAL)   // a forma final do script central 89 (auth-api:AUTH.E4.P1)
  for (const [name, id] of Object.entries(PRIVILEGE_ID)) {
    await root.query(`INSERT INTO ${C('tb_privilege')} (id, description, created_at, updated_at, deleted) VALUES (?, ?, ?, ?, 'N')`, [id, name, NOW, NOW])
  }
  const screens = new Set([...DECL.appRouteKeys, ...CONFIGURE_RULE_KEYS].map(canonicalKey))
  const keys = new Set([...screens, ...DECL.consumed.map(c => canonicalKey(c.interface)), ...DECL.reserved.map(r => canonicalKey(r.interface))])
  let id = 100
  for (const k of [...keys].sort()) {
    ids.set(k, ++id)
    await root.query(`INSERT INTO ${C('tb_interface')} (id, group_default, i18n_key, description, kind, vendor_only, created_at, updated_at, deleted)
      VALUES (?, 'Cadastros', ?, ?, ?, 'N', ?, ?, 'N')`, [id, k, k, screens.has(k) ? 'T' : 'R', NOW, NOW])
  }
  const pairs = new Set<string>()
  for (const c of DECL.consumed) if (registryRequires(c)) pairs.add(`${canonicalKey(c.interface)}|${PRIVILEGE_ID[c.privilege]}`)
  for (const k of screens) pairs.add(`${k}|${PRIVILEGE_ID.VISUALIZAR}`)
  for (const k of CONFIGURE_RULE_KEYS) pairs.add(`${k}|${PRIVILEGE_ID.CONFIGURAR}`)
  for (const r of DECL.reserved) pairs.add(`${canonicalKey(r.interface)}|${PRIVILEGE_ID[r.privilege]}`)
  for (const p of pairs) {
    const [k, pid] = p.split('|')
    await root.query(`INSERT INTO ${C('tb_interface_has_privilege')} (tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted)
      VALUES (?, ?, 'S', ?, ?, 'N')`, [ids.get(k), Number(pid), NOW, NOW])
  }
  savedCentral = process.env.AUTH_CENTRAL_DB
  process.env.AUTH_CENTRAL_DB = CENTRAL
})

afterAll(async () => {
  if (savedCentral === undefined) delete process.env.AUTH_CENTRAL_DB; else process.env.AUTH_CENTRAL_DB = savedCentral
  if (!/^auth_api_adv_p6c_[0-9a-f]{6}_central$/.test(CENTRAL)) throw new Error(`recusa apagar ${CENTRAL}`)
  await root.query(`DROP DATABASE IF EXISTS \`${CENTRAL}\``)
  await root.end()
})

const check = async () => registryCatalogProblems(await readCatalogFacts(root), DECL.consumed, DECL.reserved)
const pairWhere = (k: string, p: number): unknown[] => [ids.get(k), p]

describe('conferência do catálogo ao vivo (central falso montado da declaração)', () => {
  it('o catálogo igual à declaração: zero problema pelas leituras reais', async () => {
    const p = await check()
    expect(problemCount(p)).toBe(0)
    expect(p.configureDerived).toEqual([])
  })

  it('par a menos (um par exigido desligado: active = N) → missing', async () => {
    const c = DECL.consumed.find(x => registryRequires(x) && x.interface === 'settlements' && x.privilege === 'ALTERAR')!
    await root.query(`UPDATE ${C('tb_interface_has_privilege')} SET active = 'N' WHERE tb_interface_id = ? AND tb_privilege_id = ?`, pairWhere('settlements', 2))
    const p = await check()
    expect(p.missing.map(m => `${m.interface}|${m.privilege}`)).toEqual([`${c.interface}|${c.privilege}`])
    expect(problemCount(p)).toBe(1)
    await root.query(`UPDATE ${C('tb_interface_has_privilege')} SET active = 'S' WHERE tb_interface_id = ? AND tb_privilege_id = ?`, pairWhere('settlements', 2))
  })

  it('par a mais (que nada exige) → surplus', async () => {
    await root.query(`INSERT INTO ${C('tb_interface_has_privilege')} (tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted)
      VALUES (?, ?, 'S', ?, ?, 'N')`, [...pairWhere('settlements', PRIVILEGE_ID.TRANSMITIR), NOW, NOW])
    const p = await check()
    expect(p.surplus.map(s => `${s.interface}|${s.privilege}`)).toEqual(['settlements|TRANSMITIR'])
    expect(problemCount(p)).toBe(1)
    await root.query(`DELETE FROM ${C('tb_interface_has_privilege')} WHERE tb_interface_id = ? AND tb_privilege_id = ?`, pairWhere('settlements', PRIVILEGE_ID.TRANSMITIR))
  })

  it('reservado fora do catálogo (excluído) → reservedAbsent', async () => {
    const r = DECL.reserved[0]
    const w = pairWhere(canonicalKey(r.interface), PRIVILEGE_ID[r.privilege])
    await root.query(`UPDATE ${C('tb_interface_has_privilege')} SET deleted = 'S' WHERE tb_interface_id = ? AND tb_privilege_id = ?`, w)
    const p = await check()
    expect(p.reservedAbsent).toEqual([{ interface: r.interface, privilege: r.privilege }])
    expect(problemCount(p)).toBe(1)
    await root.query(`UPDATE ${C('tb_interface_has_privilege')} SET deleted = 'N' WHERE tb_interface_id = ? AND tb_privilege_id = ?`, w)
  })

  it('verbo renomeado (FATURAR → faturar) → misnamed', async () => {
    await root.query(`UPDATE ${C('tb_privilege')} SET description = 'faturar' WHERE id = 5`)
    const p = await check()
    expect(p.misnamed.map(m => `${m.id}:${m.description}`)).toEqual(['5:faturar'])
    await root.query(`UPDATE ${C('tb_privilege')} SET description = 'FATURAR' WHERE id = 5`)
    expect(problemCount(await check())).toBe(0)
  })
})
