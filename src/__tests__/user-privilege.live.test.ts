import 'dotenv/config'
import { centralViewStatements } from '../access-views'
import crypto from 'crypto'
import mysql, { Connection } from 'mysql2/promise'
import { AuthDbConfig } from '../db/config'
import { runMigrations } from '../db/migrations'
import { endPool, setPool } from '../db/connection'
import { installTenantWriters } from '../ops/tenant-writers'
import { fetchUserPrivileges, saveUserPrivileges, PRIVILEGE_VISUALIZAR } from '../user-privilege/user-privilege'
import type { UserScope } from '../users/users.service'
import { writeCutoverFact } from '../test-setup/live-accounts'
import { ensureInterfaceVendorOnly } from './fixtures/interface-vendor-only'

/**
 * auth-api:AUTH.E2.P4, mudança 10 — a CONCESSÃO ao vivo, em DESCARTÁVEIS (nunca `setes_central` nem `setes_*` reais):
 *   - central falso `auth_api_adv_p4p_<tag>_central` com a ESTRUTURA de `tb_user`, `tb_entity`, `tb_institution`,
 *     `tb_institution_has_user`, `tb_interface`, `tb_interface_has_privilege` e `tb_privilege`;
 *   - a casa `auth_api_adv_p4p_<tag>` pelas migrations, com as procedures da D-AU26 (`--allow-disposable`, a conta da suíte como DEFINER);
 *   - o "cliente" `…_cli` com a ESTRUTURA de `setes_setes` (contrato, concessão, módulos).
 * Prova: sem o fato, 409 e nada gravado; a lista inteira é a autoridade (concede a lista, desliga as demais); o VISUALIZAR entra com
 * qualquer verbo; a lista vazia desliga tudo; a concessão é da institution ALVO (D-GE3 — matriz e filial no mesmo schema não se misturam);
 * a leitura devolve o que foi gravado.
 */
jest.setTimeout(60_000)

const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
const host = process.env.DB_HOST ?? '127.0.0.1'
const port = Number(process.env.DB_PORT ?? 3306)
const tag = crypto.randomBytes(3).toString('hex')
const CENTRAL = `auth_api_adv_p4p_${tag}_central`
const AUTH = `auth_api_adv_p4p_${tag}`
const CLI = `auth_api_adv_p4p_${tag}_cli`
const cfg = (database: string): AuthDbConfig => ({ host, port, user: admin.user, password: admin.password, database })
const V = PRIVILEGE_VISUALIZAR, INC = 1, ALT = 2, EXC = 3
const SUPER: UserScope = { isSuper: true, institutionId: 1, schemaName: 'setes_adv_setes', userId: 101 }
const ADMIN7: UserScope = { isSuper: false, institutionId: 7, schemaName: CLI, userId: 130 }

let root: Connection
const savedEnv: Record<string, string | undefined> = {}
const rows = async (sql: string, params: unknown[] = []) => (await root.query<any[]>(sql, params))[0]
const C = (t: string) => `\`${CENTRAL}\`.\`${t}\``
const errOf = (p: Promise<unknown>) => p.then(() => null, (e: any) => ({ status: e?.statusCode, code: e?.code }))
/** O que está VIVO na concessão: `inst:iface:priv`. */
const live = async (userId: number) => (await rows(`SELECT CONCAT(tb_institution_id, ':', tb_interface_id, ':', tb_privilege_id) AS k
  FROM \`${CLI}\`.tb_user_has_privilege WHERE tb_user_id = ? AND active = 'S' AND deleted = 'N' ORDER BY 1`, [userId])).map((r: any) => r.k)

beforeAll(async () => {
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente no .env')
  root = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, dateStrings: true, charset: 'utf8mb4' })
  const [[me]] = await root.query<any[]>('SELECT CURRENT_USER() AS u')
  await root.query(`CREATE DATABASE \`${CENTRAL}\` CHARACTER SET utf8mb4`)
  for (const t of ['tb_user', 'tb_entity', 'tb_institution', 'tb_institution_has_user', 'tb_interface', 'tb_interface_has_privilege', 'tb_privilege',
    'tb_interface_has_config', 'tb_interface_has_field']) {
    await root.query(`CREATE TABLE ${C(t)} LIKE \`setes_central\`.\`${t}\``)   // só a ESTRUTURA
  }
  await ensureInterfaceVendorOnly(root, CENTRAL)   // a forma final do script central 89 (auth-api:AUTH.E4.P1)
  await root.query(`CREATE DATABASE \`${CLI}\` CHARACTER SET utf8mb4`)
  for (const t of ['tb_institution_has_interface', 'tb_user_has_privilege', 'tb_module', 'tb_module_has_interface']) {
    await root.query(`CREATE TABLE \`${CLI}\`.\`${t}\` LIKE \`setes_setes\`.\`${t}\``)
  }
  await runMigrations(cfg(AUTH))
  // auth-api:AUTH.E2.P5 (D-AU29): a tela lê o par da `vw_interface_privilege` — o texto da auth-api, etapa window, no central falso
  for (const s of centralViewStatements({ central: CENTRAL, auth: AUTH, stage: 'window' })) await root.query(s)
  await installTenantWriters(root, { house: AUTH, definer: String(me.u), allowDisposable: true })
  const now = '2026-12-12 10:00:00'
  for (const [id, name] of [[7, 'Acme']] as const) {
    await root.query(`INSERT INTO ${C('tb_entity')} (id, name_company, nick_trade, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, [id, name, name, now, now])
  }
  await root.query(`INSERT INTO ${C('tb_institution')} (id, schema_name, source_kind, active, deleted) VALUES (7, ?, 'W', 'S', 'N')`, [CLI])
  for (const [id, name] of [[40, 'Lia'], [130, 'Admin']] as const) {
    await root.query(`INSERT INTO ${C('tb_entity')} (id, name_company, nick_trade, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, [id, name, name, now, now])
    await root.query(`INSERT INTO ${C('tb_user')} (id, active, created_at, updated_at) VALUES (?, 'S', ?, ?)`, [id, now, now])
  }
  await root.query(`INSERT INTO ${C('tb_institution_has_user')} (tb_institution_id, tb_user_id, kind, active, created_at, updated_at)
    VALUES (7, 40, 'user', 'S', ?, ?), (7, 130, 'admin', 'S', ?, ?)`, [now, now, now, now])
  for (const [id, d] of [[INC, 'Incluir'], [ALT, 'Alterar'], [EXC, 'Excluir'], [V, 'Visualizar']] as const) {
    await root.query(`INSERT INTO ${C('tb_privilege')} (id, description, created_at, updated_at, deleted) VALUES (?, ?, ?, ?, 'N')`, [id, d, now, now])
  }
  for (const [id, k, group] of [[10, 'customers', 'Cadastros'], [11, 'users', 'Administração'], [12, 'report', 'Relatórios']] as const) {
    await root.query(`INSERT INTO ${C('tb_interface')} (id, group_default, i18n_key, description, kind, vendor_only, created_at, updated_at, deleted)
      VALUES (?, ?, ?, ?, 'T', 'N', ?, ?, 'N')`, [id, group, k, k, now, now])
  }
  for (const [iface, privs] of [[10, [INC, ALT, EXC, V]], [11, [ALT, V]], [12, [EXC]]] as const) {
    for (const p of privs) {
      await root.query(`INSERT INTO ${C('tb_interface_has_privilege')} (tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted)
        VALUES (?, ?, 'S', ?, ?, 'N')`, [iface, p, now, now])
    }
  }
  for (const inst of [7, 8]) for (const iface of [10, 11, 12]) {
    await root.query(`INSERT INTO \`${CLI}\`.tb_institution_has_interface (tb_institution_id, tb_interface_id, active, created_at, updated_at, deleted)
      VALUES (?, ?, 'S', ?, ?, 'N')`, [inst, iface, now, now])
  }
  for (const [k, v] of Object.entries({
    DB_HOST: host, DB_PORT: String(port), DB_USER: admin.user, DB_PASSWORD: admin.password, AUTH_DB_NAME: AUTH, AUTH_CENTRAL_DB: CENTRAL, NODE_ENV: 'test',
  })) { savedEnv[k] = process.env[k]; process.env[k] = v }
  setPool(null)
})

afterAll(async () => {
  await endPool()
  for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  for (const db of [AUTH, CENTRAL, CLI]) {
    if (!/^auth_api_adv_p4p_[0-9a-f]{6}(_central|_cli)?$/.test(db)) throw new Error(`recusa apagar ${db}`)
    await root.query(`DROP DATABASE IF EXISTS \`${db}\``)
  }
  await root.end()
})

describe('a concessão ao vivo (procedure sp_user_privilege_set)', () => {
  it('sem o fato da janela: 409 ACCESS_WRITE_CUTOVER_PENDING e nada gravado; depois o ATO grava o fato', async () => {
    expect(await errOf(saveUserPrivileges(ADMIN7, 40, 10, [INC], null))).toEqual({ status: 409, code: 'ACCESS_WRITE_CUTOVER_PENDING' })
    expect(await live(40)).toEqual([])
    await writeCutoverFact(AUTH)   // o ATO, uma vez — pela conta de migração (a 004)
  })

  it('o VISUALIZAR entra com qualquer verbo (D-PV58); a leitura devolve o gravado; users (perfil admin) nem aparece', async () => {
    await saveUserPrivileges(ADMIN7, 40, 10, [INC], null)
    expect(await live(40)).toEqual([`7:10:${INC}`, `7:10:${V}`])
    const read = await fetchUserPrivileges(ADMIN7, 40, null)
    expect(read.map(r => r.i18nKey)).toEqual(['customers', 'report'])
    expect(read[0].privileges.filter(p => p.granted === 'S').map(p => p.privilegeId).sort()).toEqual([INC, V])
  })

  it('a lista inteira é a autoridade: concede a lista e desliga as demais (sem reviver nem duplicar)', async () => {
    await saveUserPrivileges(ADMIN7, 40, 10, [ALT, EXC], null)
    expect(await live(40)).toEqual([`7:10:${ALT}`, `7:10:${EXC}`, `7:10:${V}`])
    await saveUserPrivileges(ADMIN7, 40, 10, [INC], null)
    expect(await live(40)).toEqual([`7:10:${INC}`, `7:10:${V}`])
    const all = await rows(`SELECT COUNT(*) AS n FROM \`${CLI}\`.tb_user_has_privilege WHERE tb_user_id = 40 AND tb_interface_id = 10`)
    expect(Number(all[0].n)).toBeLessThanOrEqual(4)   // uma linha por (usuário, institution, interface, privilégio) — a revogada é reaproveitada
  })

  it('interface sem VISUALIZAR no catálogo: grava só o verbo; a lista vazia desliga tudo (D-PV59)', async () => {
    await saveUserPrivileges(ADMIN7, 40, 12, [EXC], null)
    expect(await live(40)).toEqual([`7:10:${INC}`, `7:10:${V}`, `7:12:${EXC}`])
    await saveUserPrivileges(ADMIN7, 40, 10, [], null)
    expect(await live(40)).toEqual([`7:12:${EXC}`])
    await saveUserPrivileges(ADMIN7, 40, 12, [], null)
    expect(await live(40)).toEqual([])
  })

  it('D-GE3: a concessão gravada para outra institution do MESMO schema (8) não toca a de 7 — e a leitura de 7 não a vê', async () => {
    // o central do dev tem `schema_name` UNIQUE: a filial no mesmo schema não chega pelo serviço; a linha dela vem pela procedure
    await saveUserPrivileges(ADMIN7, 40, 10, [ALT], null)
    await root.query(`CALL \`${AUTH}\`.sp_user_privilege_set(?, 8, 40, 10, ?)`, [CLI, String(EXC)])
    expect(await live(40)).toEqual([`7:10:${ALT}`, `7:10:${V}`, `8:10:${EXC}`])
    const matriz = await fetchUserPrivileges(ADMIN7, 40, null)
    expect(matriz[0].privileges.filter(p => p.granted === 'S').map(p => p.privilegeId).sort()).toEqual([ALT, V])
    await saveUserPrivileges(ADMIN7, 40, 10, [], null)
    expect(await live(40)).toEqual([`8:10:${EXC}`])
  })

  it('as recusas não gravam: perfil admin (users), fora do catálogo, sem vínculo', async () => {
    const before = await live(40)
    expect(await errOf(saveUserPrivileges(ADMIN7, 40, 11, [V], null))).toEqual({ status: 400, code: 'PRIVILEGE_ADMIN_PROFILE' })
    expect((await errOf(saveUserPrivileges(ADMIN7, 40, 10, [99], null)))?.status).toBe(400)
    expect((await errOf(saveUserPrivileges(ADMIN7, 130 + 1, 10, [V], null)))?.status).toBe(404)
    expect(await live(40)).toEqual(before)
  })
})
