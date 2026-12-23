import 'dotenv/config'
import crypto from 'crypto'
import mysql, { Connection } from 'mysql2/promise'
import { AuthDbConfig } from '../db/config'
import { runMigrations } from '../db/migrations'
import { createAuthPool } from '../db/pool'
import { endPool, setPool } from '../db/connection'
import { installTenantWriters } from '../ops/tenant-writers'
import {
  setInstitutionInterface, saveClientGrant, grantStructuralInterfaces, grantStructuralInterfacesToActive, getInstitutionInterfaces,
  fetchGrants, STRUCTURAL_INTERFACE_KEYS,
} from '../license/license'
import { writeCutoverFact } from '../test-setup/live-accounts'
import { ensureInterfaceVendorOnly } from './fixtures/interface-vendor-only'

/**
 * auth-api:AUTH.E2.P4, mudança 8 — a LICENÇA ao vivo, em DESCARTÁVEIS (nunca `setes_central` nem `setes_*` reais):
 *   - central falso `auth_api_adv_p4l_<tag>_central` com a ESTRUTURA de `tb_institution`, `tb_entity` e `tb_interface` (`CREATE TABLE …
 *     LIKE`; nenhuma linha lida de lá);
 *   - a casa `auth_api_adv_p4l_<tag>` pelas migrations, com as procedures da D-AU26 (`--allow-disposable`, a conta da suíte como DEFINER);
 *   - três "clientes" `…_cli1`, `…_cli2` e `…_cli3` com a ESTRUTURA de `setes_setes.tb_institution_has_interface`.
 * Prova: sem o fato, 409 e o boot SOBE sem escrever; com o fato, a marca pelas duas portas grava pela procedure (idempotente); o boot
 * concede as estruturais a cada ATIVA numa transação (o `schema_name` é UNIQUE no central — a filial do mesmo schema do setes-api não
 * existe mais aqui), é idempotente e não revive a revogada (A-TM11).
 */
jest.setTimeout(60_000)

const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
const host = process.env.DB_HOST ?? '127.0.0.1'
const port = Number(process.env.DB_PORT ?? 3306)
const tag = crypto.randomBytes(3).toString('hex')
const CENTRAL = `auth_api_adv_p4l_${tag}_central`
const AUTH = `auth_api_adv_p4l_${tag}`
const CLI1 = `auth_api_adv_p4l_${tag}_cli1`
const CLI2 = `auth_api_adv_p4l_${tag}_cli2`
const CLI3 = `auth_api_adv_p4l_${tag}_cli3`
const cfg = (database: string): AuthDbConfig => ({ host, port, user: admin.user, password: admin.password, database })
const SCOPE_SUPER = { isSuper: true, userId: 1 }

let root: Connection
const savedEnv: Record<string, string | undefined> = {}
const rows = async (sql: string, params: unknown[] = []) => (await root.query<any[]>(sql, params))[0]
const C = (t: string) => `\`${CENTRAL}\`.\`${t}\``
const licenses = async (db: string) => rows(
  `SELECT tb_institution_id AS inst, tb_interface_id AS iface, active, deleted FROM \`${db}\`.tb_institution_has_interface ORDER BY 1, 2`)

beforeAll(async () => {
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente no .env')
  root = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, dateStrings: true, charset: 'utf8mb4' })
  const [[me]] = await root.query<any[]>('SELECT CURRENT_USER() AS u')
  await root.query(`CREATE DATABASE \`${CENTRAL}\` CHARACTER SET utf8mb4`)
  for (const t of ['tb_institution', 'tb_entity', 'tb_interface']) await root.query(`CREATE TABLE ${C(t)} LIKE \`setes_central\`.\`${t}\``)
  await ensureInterfaceVendorOnly(root, CENTRAL)   // a forma final do script central 89 (auth-api:AUTH.E4.P1)
  for (const db of [CLI1, CLI2, CLI3]) {
    await root.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4`)
    await root.query(`CREATE TABLE \`${db}\`.tb_institution_has_interface LIKE \`setes_setes\`.tb_institution_has_interface`)
  }
  await runMigrations(cfg(AUTH))
  await installTenantWriters(root, { house: AUTH, definer: String(me.u), allowDisposable: true })
  const now = '2026-12-12 10:00:00'
  // 7, 8 e 9 ativas, cada uma no seu schema; 20 inativa e 21 apagada (schemas que nem existem — o passo não os toca)
  for (const [id, schema, name, active, deleted] of [
    [7, CLI1, 'Acme', 'S', 'N'], [8, CLI3, 'Acme Filial', 'S', 'N'], [9, CLI2, 'Beta', 'S', 'N'],
    [20, `${CLI2}_x`, 'Parada', 'N', 'N'], [21, `${CLI2}_y`, 'Apagada', 'S', 'S'],
  ] as const) {
    await root.query(`INSERT INTO ${C('tb_entity')} (id, name_company, nick_trade, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, [id, name, name, now, now])
    await root.query(`INSERT INTO ${C('tb_institution')} (id, schema_name, source_kind, active, deleted) VALUES (?, ?, 'W', ?, ?)`, [id, schema, active, deleted])
  }
  const ifaces: [number, string, string, string][] = [
    ...STRUCTURAL_INTERFACE_KEYS.map((k, i) => [i + 1, k, 'T', 'Administração'] as [number, string, string, string]),
    [30, 'customers', 'T', 'Cadastros'], [31, 'institution-interfaces', 'T', 'Super'],
  ]
  for (const [id, k, kind, group] of ifaces) {
    await root.query(`INSERT INTO ${C('tb_interface')} (id, group_default, i18n_key, description, kind, vendor_only, created_at, updated_at, deleted)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'N')`, [id, group, k, k, kind, group === 'Super' ? 'S' : 'N', now, now])
  }
  for (const [k, v] of Object.entries({
    DB_HOST: host, DB_PORT: String(port), DB_USER: admin.user, DB_PASSWORD: admin.password, AUTH_DB_NAME: AUTH, AUTH_CENTRAL_DB: CENTRAL, NODE_ENV: 'test',
  })) { savedEnv[k] = process.env[k]; process.env[k] = v }
  setPool(null)
})

afterAll(async () => {
  await endPool()
  for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  for (const db of [AUTH, CENTRAL, CLI1, CLI2, CLI3]) {
    if (!/^auth_api_adv_p4l_[0-9a-f]{6}(_central|_cli1|_cli2|_cli3)?$/.test(db)) throw new Error(`recusa apagar ${db}`)
    await root.query(`DROP DATABASE IF EXISTS \`${db}\``)
  }
  await root.end()
})

describe('licença ao vivo (procedures da D-AU26 em descartáveis)', () => {
  it('sem o fato: a marca e o onboarding → 409; o passo do boot NÃO escreve e o boot sobe', async () => {
    await expect(setInstitutionInterface(7, 30, true)).rejects.toMatchObject({ statusCode: 409, code: 'ACCESS_WRITE_CUTOVER_PENDING' })
    await expect(grantStructuralInterfaces(7)).rejects.toMatchObject({ statusCode: 409, code: 'ACCESS_WRITE_CUTOVER_PENDING' })
    const bootPool = createAuthPool(cfg(AUTH))
    try {
      expect(await grantStructuralInterfacesToActive(bootPool)).toBe('sem o fato da janela: nenhuma estrutural concedida — até a janela concede o setes-api')
    } finally { await bootPool.end() }
    expect(await licenses(CLI1)).toEqual([])
    expect(await licenses(CLI2)).toEqual([])
    await writeCutoverFact(AUTH)   // o ATO, uma vez — pela conta de migração (a 004)
  })

  it('o passo do boot: cada ATIVA recebe as 6, numa transação; a 2ª rodada não cria nada', async () => {
    const bootPool = createAuthPool(cfg(AUTH))
    try {
      expect(await grantStructuralInterfacesToActive(bootPool)).toBe('3 estabelecimento(s) ativo(s), 18 concessão(ões) nova(s) [7:+6 8:+6 9:+6]')
      expect(await grantStructuralInterfacesToActive(bootPool)).toBe('3 estabelecimento(s) ativo(s), 0 concessão(ões) nova(s)')
    } finally { await bootPool.end() }
    expect((await licenses(CLI1)).map((r: any) => r.inst)).toEqual([7, 7, 7, 7, 7, 7])
    expect((await licenses(CLI3)).map((r: any) => r.inst)).toEqual([8, 8, 8, 8, 8, 8])
    expect((await licenses(CLI2)).map((r: any) => r.inst)).toEqual([9, 9, 9, 9, 9, 9])
  })

  it('a marca pela porta do Super: concede, idempotente, revoga soft; outra institution não herda (D-GE4)', async () => {
    expect(await setInstitutionInterface(7, 30, true)).toEqual({ interfaceId: 30, linked: true, changed: true })
    expect(await setInstitutionInterface(7, 30, true)).toEqual({ interfaceId: 30, linked: true, changed: false })
    expect((await getInstitutionInterfaces(7)).find(i => i.id === 30)?.granted).toBe(true)
    expect((await getInstitutionInterfaces(8)).find(i => i.id === 30)?.granted).toBe(false)
    expect(await setInstitutionInterface(7, 30, false)).toEqual({ interfaceId: 30, linked: false, changed: true })
    expect(await setInstitutionInterface(7, 30, false)).toEqual({ interfaceId: 30, linked: false, changed: false })
    expect((await licenses(CLI1)).filter((r: any) => r.iface === 30)).toEqual([{ inst: 7, iface: 30, active: 'N', deleted: 'N' }])
  })

  it('A-TM11: a estrutural REVOGADA pelo Super não volta no boot; a que falta nasce', async () => {
    expect(await setInstitutionInterface(9, 1, false)).toMatchObject({ changed: true })
    await root.query(`DELETE FROM \`${CLI2}\`.tb_institution_has_interface WHERE tb_institution_id = 9 AND tb_interface_id = 2`)
    const bootPool = createAuthPool(cfg(AUTH))
    try {
      expect(await grantStructuralInterfacesToActive(bootPool)).toBe('3 estabelecimento(s) ativo(s), 1 concessão(ões) nova(s) [9:+1]')
    } finally { await bootPool.end() }
    expect((await licenses(CLI2)).filter((r: any) => r.iface <= 2))
      .toEqual([{ inst: 9, iface: 1, active: 'N', deleted: 'N' }, { inst: 9, iface: 2, active: 'S', deleted: 'N' }])
  })

  it('a porta delegada: só vendáveis na lista; estrutural não se revoga (409) e o Super não se vende (400) — nada escrito', async () => {
    expect((await fetchGrants(9, SCOPE_SUPER)).map(i => i.id).sort((a, b) => a - b)).toEqual([...STRUCTURAL_INTERFACE_KEYS.map((_, i) => i + 1), 30].sort((a, b) => a - b))
    const before = await licenses(CLI2)
    await expect(saveClientGrant(9, 3, false, SCOPE_SUPER)).rejects.toMatchObject({ statusCode: 409, code: 'INTERFACE_STRUCTURAL_LOCKED' })
    await expect(saveClientGrant(9, 31, true, SCOPE_SUPER)).rejects.toMatchObject({ statusCode: 400, code: 'INTERFACE_NOT_SELLABLE' })
    await expect(saveClientGrant(21, 30, true, SCOPE_SUPER)).rejects.toMatchObject({ statusCode: 404 })
    expect(await licenses(CLI2)).toEqual(before)
    expect(await saveClientGrant(9, 30, true, SCOPE_SUPER)).toEqual({ interfaceId: 30, linked: true, changed: true })
  })

  // auth-api:AUTH.E4.P1 (PM-33): o vendável sai da marca `vendor_only`, não do nome do grupo
  it("a marca decide o vendável: a tela 'S' noutro grupo não se vende; a 'N' no grupo \"Super\" se vende", async () => {
    const now = '2026-12-12 10:00:00'
    await root.query(`INSERT INTO ${C('tb_interface')} (id, group_default, i18n_key, description, kind, vendor_only, created_at, updated_at, deleted)
      VALUES (32, 'Vendas', 'house-panel', 'house-panel', 'T', 'S', ?, ?, 'N'), (33, 'Super', 'client-tool', 'client-tool', 'T', 'N', ?, ?, 'N')`,
      [now, now, now, now])
    const ids = (await fetchGrants(9, SCOPE_SUPER)).map(i => i.id)
    expect([ids.includes(32), ids.includes(33), ids.includes(31)]).toEqual([false, true, false])
    const before = await licenses(CLI2)
    await expect(saveClientGrant(9, 32, true, SCOPE_SUPER)).rejects.toMatchObject({ statusCode: 400, code: 'INTERFACE_NOT_SELLABLE' })
    expect(await licenses(CLI2)).toEqual(before)
    expect(await saveClientGrant(9, 33, true, SCOPE_SUPER)).toEqual({ interfaceId: 33, linked: true, changed: true })
  })
})
