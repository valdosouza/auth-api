import 'dotenv/config'
import { centralViewStatements } from '../access-views'
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { execFileSync } from 'child_process'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import mysql, { Connection } from 'mysql2/promise'
import { AuthDbConfig } from '../db/config'
import { runMigrations } from '../db/migrations'
import { getPool, setPool, endPool } from '../db/connection'
import { detectLockWaitSupport } from '../db/contention'
import { createApp } from '../app'
import { hashPassword, md5Password } from '../credential/password'
import { logger } from '../log'
import {
  setLoginRefusalFloor, LOGIN_REFUSAL_FLOOR_MS, setPasswordResetResponseFloor, PASSWORD_RESET_RESPONSE_FLOOR_MS,
  waitForPendingPasswordResets, LOGIN_REFUSED_MESSAGE,
} from '../login/auth.service'
import { assertLoginReady } from '../login/readiness'
import { CENTRAL_READS } from '../login/central-readiness'
import { writeCutoverFact } from '../test-setup/live-accounts'
import { ensureInterfaceVendorOnly } from './fixtures/interface-vendor-only'

/**
 * auth-api:AUTH.E2.P3 — suíte AO VIVO do login, em DESCARTÁVEIS (nunca `setes_central` real nem `setes_*`):
 *  - central falso `auth_api_adv_p3_<tag>_central` com a ESTRUTURA de `setes_central` (`CREATE TABLE … LIKE` das tabelas que o login usa —
 *    nenhuma linha lida de lá) e a `vw_user_link` recriada do `sql/70` com o nome do banco trocado;
 *  - o banco da casa `auth_api_adv_p3_<tag>` pelas migrations.
 * Prova de ponta a ponta pelas rotas `/v1`: login certo (token sem `role`), errado (a mesma 401), bloqueio, rehash MD5, aceite do convite só
 * com papel T, seleção/troca, recuperação e troca com código (o código de outro segredo NÃO confere — D-AU17), "minha senha", e o script do
 * Super em ensaio e `--vai`. Roda com `npm run test:live` (usuário administrativo do dev, do `.env`). E-mail: SMTP ausente → só log.
 */
jest.setTimeout(120_000)

const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
const host = process.env.DB_HOST ?? '127.0.0.1'
const port = Number(process.env.DB_PORT ?? 3306)
const tag = crypto.randomBytes(3).toString('hex')
const CENTRAL = `auth_api_adv_p3_${tag}_central`
const AUTH = `auth_api_adv_p3_${tag}`
const cfg = (database: string): AuthDbConfig => ({ host, port, user: admin.user, password: admin.password, database })
const ROOT_DIR = path.resolve(__dirname, '..', '..')
const VIEWS_SQL = 'D:/Analise/Gestao2027/sql/70_user_access_central_views.sql'

const PW = {
  super: 'Galaxia#Norte2026',
  legacy: 'Legado#Antigo77',
  multi: 'Multiplo#Vinculo9',
  admin: 'Inicial#DoAdmin55',
  invited: 'Convidado#Titular8',
  block: 'Bloqueio#Certo42',
  none: 'SemCredencial#1',
}
const MAIL = {
  super: 'super@adv.test', legacy: 'legado@adv.test', multi: 'multi@adv.test', admin: 'inicial@adv.test',
  invited: 'convidado@adv.test', block: 'bloqueio@adv.test', none: 'semcred@adv.test',
}

let root: Connection
let app: ReturnType<typeof createApp>
const savedEnv: Record<string, string | undefined> = {}
let infoSpy: jest.SpyInstance

async function one(sql: string, params: unknown[] = []): Promise<any> {
  const [rows] = await root.query<any[]>(sql, params)
  return rows[0]
}
const cred = (id: number) => one(`SELECT * FROM \`${AUTH}\`.tb_user_credential WHERE tb_user_id = ?`, [id])
const login = (email: string, password: string) => request(app).post('/v1/login').send({ email, password })
function decode(token: string): { header: any; payload: any } {
  return jwt.decode(token, { complete: true }) as any
}
/** O último código que o modo dev levou ao log (SMTP ausente — D-RS5), pela mensagem e pelo usuário. */
function lastLoggedCode(prefix: string, userId: number): string {
  const calls = infoSpy.mock.calls.filter(c => String(c[0]).startsWith(prefix) && (c[1] as any)?.userId === userId)
  const code = (calls.at(-1)?.[1] as any)?.code
  if (!code) throw new Error(`nenhum código no log para ${prefix} / ${userId}`)
  return String(code)
}

beforeAll(async () => {
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente no .env')
  root = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, dateStrings: true, charset: 'utf8mb4' })
  await root.query(`SET time_zone = '+00:00'`)
  await root.query(`CREATE DATABASE \`${CENTRAL}\` CHARACTER SET utf8mb4`)
  // toda tabela que a auth-api LÊ no central (a sonda do boot lê cada uma — CENTRAL_READS cresceu no AUTH.E2.P4); a view vem à parte
  for (const t of Object.keys(CENTRAL_READS).filter(t => !t.startsWith('vw_'))) {
    await root.query(`CREATE TABLE \`${CENTRAL}\`.\`${t}\` LIKE \`setes_central\`.\`${t}\``)   // só a ESTRUTURA
  }
  await ensureInterfaceVendorOnly(root, CENTRAL)   // a forma final do script central 89 (auth-api:AUTH.E4.P1)
  // a vw_user_link do sql/70, com o nome do banco trocado
  const sql70 = fs.readFileSync(VIEWS_SQL, 'utf8')
  // auth-api:AUTH.E2.P5: a `vw_interface_catalog` do sql/70 também (a base da `vw_interface_privilege`, que o boot passou a ler — D-AU36)
  for (const v of ['vw_user_link', 'vw_interface_catalog']) {
    const start = sql70.indexOf(`CREATE OR REPLACE SQL SECURITY DEFINER VIEW \`setes_central\`.\`${v}\``)
    if (start < 0) throw new Error(`${v} não achada no sql/70`)
    const view = sql70.slice(start, sql70.indexOf(';', start)).split('`setes_central`').join(`\`${CENTRAL}\``)
    if (/setes_central/.test(view)) throw new Error('a view ainda cita setes_central')
    await root.query(view)
  }
  // a etapa ADITIVA do texto da auth-api (só a `vw_interface_privilege`), sobre as tabelas de config/campo que ela lê
  for (const t of ['tb_interface_has_config', 'tb_interface_has_field']) {
    await root.query(`CREATE TABLE IF NOT EXISTS \`${CENTRAL}\`.\`${t}\` LIKE \`setes_central\`.\`${t}\``)
  }
  for (const s of centralViewStatements({ central: CENTRAL, stage: 'additive' })) await root.query(s)
  await runMigrations(cfg(AUTH))

  const now = '2026-11-15 10:00:00'
  // `source_kind` (NOT NULL, CHECK W/D) entrou no `setes_central` do dev depois do P3 — a cópia LIKE o exige
  await root.query(`INSERT INTO \`${CENTRAL}\`.tb_institution (id, schema_name, source_kind, active, created_at, updated_at, deleted) VALUES
    (1, 'setes_adv_setes', 'W', 'S', ?, ?, 'N'), (2, 'setes_adv_alpha', 'W', 'S', ?, ?, 'N')`, [now, now, now, now])
  await root.query(`INSERT INTO \`${CENTRAL}\`.tb_entity (id, name_company, nick_trade, created_at, updated_at, deleted) VALUES
    (1, 'SETES', 'GESTAO COMPUTACIONAL SETES', ?, ?, 'N'), (2, 'ALPHA', 'Empresa Alpha', ?, ?, 'N')`, [now, now, now, now])
  for (const id of [1, 2, 3, 4, 5, 6, 7]) {
    await root.query(`INSERT INTO \`${CENTRAL}\`.tb_user (id, password, active, created_at, updated_at, deleted) VALUES (?, NULL, 'S', ?, ?, 'N')`,
      [id, now, now])
  }
  const link = (inst: number, user: number, kind: string, active = 'S', invitedAt: string | null = null) => root.query(
    `INSERT INTO \`${CENTRAL}\`.tb_institution_has_user (tb_institution_id, tb_user_id, kind, active, invited_at, created_at, updated_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'N')`, [inst, user, kind, active, invitedAt, now, now])
  await link(1, 1, 'super')                                   // 1: o Super (único ativo)
  await link(2, 2, 'admin')                                   // 2: MD5 legado
  await link(1, 3, 'user'); await link(2, 3, 'user')          // 3: dois vínculos (seleção/troca, "minha senha")
  await link(1, 4, 'user'); await link(2, 4, 'user', 'N', '2026-11-14 09:00:00')   // 4: senha do admin (A) + convite pendente
  await link(2, 5, 'user', 'N', '2026-11-14 09:00:00')        // 5: só o convite pendente, senha do titular (T)
  await link(2, 6, 'user')                                    // 6: o bloqueio
  await link(2, 7, 'user')                                    // 7: SEM credencial

  const ins = async (id: number, email: string, hash: string, role: string | null) => root.query(
    `INSERT INTO \`${AUTH}\`.tb_user_credential (tb_user_id, login_email, password_hash, password_set_at, password_author_role, created_at)
     VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP())`, [id, email, hash, role ? '2026-11-01 00:00:00' : null, role])
  await ins(1, MAIL.super, await hashPassword(PW.super), 'T')
  await ins(2, MAIL.legacy, md5Password(PW.legacy), null)
  await ins(3, MAIL.multi, await hashPassword(PW.multi), 'T')
  await ins(4, MAIL.admin, await hashPassword(PW.admin), 'A')
  await ins(5, MAIL.invited, await hashPassword(PW.invited), 'T')
  await ins(6, MAIL.block, await hashPassword(PW.block), 'T')

  for (const [k, v] of Object.entries({
    DB_HOST: host, DB_PORT: String(port), DB_USER: admin.user, DB_PASSWORD: admin.password, AUTH_DB_NAME: AUTH, AUTH_CENTRAL_DB: CENTRAL,
    SMTP_HOST: '', OPS_ALERT_EMAIL: '', NODE_ENV: 'test',
  })) { savedEnv[k] = process.env[k]; process.env[k] = v }
  setPool(null)
  await detectLockWaitSupport(getPool())
  app = createApp({ pool: getPool() })
  setLoginRefusalFloor(0)
  setPasswordResetResponseFloor(0)
  infoSpy = jest.spyOn(logger, 'info')
})

afterAll(async () => {
  infoSpy?.mockRestore()
  setLoginRefusalFloor(LOGIN_REFUSAL_FLOOR_MS)
  setPasswordResetResponseFloor(PASSWORD_RESET_RESPONSE_FLOOR_MS)
  await waitForPendingPasswordResets().catch(() => undefined)
  await endPool().catch(() => undefined)
  for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  for (const db of [AUTH, CENTRAL]) {
    if (!/^auth_api_adv_p3_[0-9a-f]{6}(_central)?$/.test(db)) throw new Error(`recusa apagar ${db}`)
    await root?.query(`DROP DATABASE IF EXISTS \`${db}\``)
  }
  await root?.end()
})

describe('boot do login sobre os descartáveis', () => {
  it('as conferências do login passam (chaves, segredo, senhas comuns, tabelas, leitura central)', async () => {
    await expect(assertLoginReady(getPool())).resolves.toBeUndefined()
  })
})

describe('POST /v1/login', () => {
  it('certo: token FINAL só com identidade (sem role), kid da auth-api; context com o perfil vivo', async () => {
    const res = await login(MAIL.super, PW.super)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ ok: true, context: { profile: 'super' } })
    const { header, payload } = decode(res.body.token)
    expect(header).toMatchObject({ alg: 'RS256', kid: process.env.AUTH_JWT_KID })
    expect(Object.keys(payload).sort()).toEqual(['exp', 'iat', 'institutionId', 'schemaName', 'userId'])
    expect(payload).toMatchObject({ institutionId: 1, userId: 1, schemaName: 'setes_adv_setes' })
    expect(payload.role).toBeUndefined()
  })

  it('errado, inexistente e sem credencial: a MESMA 401 (D-EA6)', async () => {
    const wrong = await login(MAIL.super, 'Errada#Mesmo123')
    const ghost = await login('ninguem@adv.test', PW.super)
    const noCred = await login(MAIL.none, PW.none)
    for (const r of [wrong, ghost, noCred]) {
      expect(r.status).toBe(401)
      expect(r.body).toEqual({ error: LOGIN_REFUSED_MESSAGE })
    }
    const n = await one(`SELECT COUNT(*) AS n FROM \`${AUTH}\`.tb_user_login_failure WHERE tb_user_id = 1`)
    expect(Number(n.n)).toBe(1)                               // só a senha errada da conta existente vira falha
  })

  it('bloqueio: 10 erradas em 15 min bloqueiam — a 11ª, mesmo CERTA, é a mesma 401; aviso ao dono uma vez', async () => {
    for (let i = 0; i < 10; i++) expect((await login(MAIL.block, `Errada#${i}xyzw`)).status).toBe(401)
    const right = await login(MAIL.block, PW.block)
    expect(right.status).toBe(401)
    expect(right.body).toEqual({ error: LOGIN_REFUSED_MESSAGE })
    expect(Number((await one(`SELECT COUNT(*) AS n FROM \`${AUTH}\`.tb_user_login_failure WHERE tb_user_id = 6`)).n)).toBe(10)
    expect(Number((await one(`SELECT COUNT(*) AS n FROM \`${AUTH}\`.tb_user_login_block_notice WHERE tb_user_id = 6`)).n)).toBe(1)
    await waitForPendingPasswordResets()
  })

  it('MD5 legado: o login certo regrava em scrypt por compare-and-set, sem tocar password_set_at nem o papel', async () => {
    const before = await cred(2)
    expect(before.password_hash).toMatch(/^[0-9A-F]{32}$/)
    const res = await login(MAIL.legacy, PW.legacy)
    expect(res.status).toBe(200)
    expect(res.body.context).toEqual({ profile: 'admin' })
    const after = await cred(2)
    expect(after.password_hash).toMatch(/^scrypt\$/)
    expect(after.password_set_at).toBeNull()
    expect(after.password_author_role).toBeNull()
    expect((await login(MAIL.legacy, PW.legacy)).status).toBe(200)   // a senha segue a mesma
  })

  it('convite: com a senha do ADMIN (A) espera e avisa; com a do TITULAR (T) o login é o aceite — só com o fato da janela (D-AU31)', async () => {
    const a = await login(MAIL.admin, PW.admin)
    expect(a.status).toBe(200)
    expect(a.body.pendingInvitesNeedOwnPassword).toBe(true)
    const pending = await one(`SELECT active, accepted_at FROM \`${CENTRAL}\`.tb_institution_has_user WHERE tb_user_id = 4 AND tb_institution_id = 2`)
    expect(pending).toEqual({ active: 'N', accepted_at: null })

    // D-AU31 (auth-api:AUTH.E2.P4): SEM o fato da janela o login do titular entra nos vínculos que já tem e NÃO aceita — o convite segue
    // pendente (só convite e nenhum vínculo vivo = a recusa neutra de "sem vínculo"); o ATO grava o fato e o login seguinte é o aceite
    expect((await login(MAIL.invited, PW.invited)).status).toBe(401)
    expect(await one(`SELECT active, accepted_at FROM \`${CENTRAL}\`.tb_institution_has_user WHERE tb_user_id = 5`))
      .toEqual({ active: 'N', accepted_at: null })
    await writeCutoverFact(AUTH)   // o ATO, uma vez — pela conta de migração (a 004)

    const t = await login(MAIL.invited, PW.invited)
    expect(t.status).toBe(200)
    expect(t.body.pendingInvitesNeedOwnPassword).toBeUndefined()
    expect(decode(t.body.token).payload).toMatchObject({ institutionId: 2, userId: 5 })
    const accepted = await one(`SELECT active, invited_at, accepted_at FROM \`${CENTRAL}\`.tb_institution_has_user WHERE tb_user_id = 5`)
    expect(accepted.active).toBe('S')
    expect(accepted.accepted_at > accepted.invited_at).toBe(true)
  })
})

describe('seleção e troca de estabelecimento', () => {
  let finalToken = ''
  it('dois vínculos: token de SELEÇÃO; select-institution cunha o final (sem role) com o perfil vivo', async () => {
    const res = await login(MAIL.multi, PW.multi)
    expect(res.body).toMatchObject({ ok: true, select: true })
    expect(res.body.institutions.map((i: any) => i.institutionId).sort()).toEqual([1, 2])
    expect(decode(res.body.selectionToken).payload).toMatchObject({ userId: 3, scope: 'select-institution' })
    const sel = await request(app).post('/v1/select-institution').set('Authorization', `Bearer ${res.body.selectionToken}`).send({ institutionId: 2 })
    expect(sel.status).toBe(200)
    expect(sel.body.context).toEqual({ profile: 'user' })
    expect(decode(sel.body.token).payload.role).toBeUndefined()
    finalToken = sel.body.token
    const bad = await request(app).post('/v1/select-institution').set('Authorization', `Bearer ${res.body.selectionToken}`).send({ institutionId: 99 })
    expect(bad.status).toBe(403)
  })

  it('switch-institution com o token final; o de seleção não autentica', async () => {
    await new Promise(r => setTimeout(r, 1100))   // passa do segundo do iat: um iat NOVO apareceria se a troca renovasse
    const sw = await request(app).post('/v1/switch-institution').set('Authorization', `Bearer ${finalToken}`).send({ institutionId: 1 })
    expect(sw.status).toBe(200)
    expect(decode(sw.body.token).payload).toMatchObject({ institutionId: 1, userId: 3, schemaName: 'setes_adv_setes' })
    // re-gate adversarial do P3: renovar não lava a sessão — o token da troca HERDA o iat e o exp do apresentado (decisão 19: sem refresh)
    const before = decode(finalToken).payload
    const after = decode(sw.body.token).payload
    expect([after.iat, after.exp]).toEqual([before.iat, before.exp])
    const noLink = await request(app).post('/v1/switch-institution').set('Authorization', `Bearer ${finalToken}`).send({ institutionId: 99 })
    expect(noLink.status).toBe(403)
  })

  it('vínculo inativado: a sessão viva cai (401 SESSION_REVOKED)', async () => {
    await root.query(`UPDATE \`${CENTRAL}\`.tb_institution_has_user SET active = 'N' WHERE tb_user_id = 3 AND tb_institution_id = 2`)
    try {
      const r = await request(app).post('/v1/switch-institution').set('Authorization', `Bearer ${finalToken}`).send({ institutionId: 1 })
      expect(r.status).toBe(401)
      expect(r.body.code).toBe('SESSION_REVOKED')
    } finally {
      await root.query(`UPDATE \`${CENTRAL}\`.tb_institution_has_user SET active = 'S' WHERE tb_user_id = 3 AND tb_institution_id = 2`)
    }
  })
})

describe('recuperação e troca com código (Q-PV38, D-AU17)', () => {
  it('um código aberto com OUTRO segredo (o derivado do setes-api) não confere', async () => {
    const c = await cred(4)
    const foreign = crypto.createHmac('sha256', 'segredo-do-setes-api-que-nao-vale-aqui')
      .update(`4:1:${c.password_hash}:${c.login_email}:123456`).digest('hex')
    await root.query(`INSERT INTO \`${AUTH}\`.tb_user_password_reset (tb_user_id, seq, code_hmac, failed_attempts, created_at)
      VALUES (4, 1, ?, 0, UTC_TIMESTAMP())`, [foreign])
    const r = await request(app).post('/v1/change-password').send({ email: MAIL.admin, code: '123456', newPassword: 'NovaDoTitular#2026' })
    expect(r.status).toBe(401)
    expect(r.body).toEqual({ error: 'Código inválido ou expirado' })
  })

  it('o código emitido confere: troca a senha com papel T; o login seguinte é o aceite do convite', async () => {
    const rec = await request(app).post('/v1/recovery-password').send({ email: MAIL.admin })
    expect(rec.status).toBe(200)
    expect(rec.body).toEqual({ ok: true, message: 'Se o email existir, um código de recuperação foi enviado' })
    expect((await request(app).post('/v1/recovery-password').send({ email: 'ninguem@adv.test' })).body).toEqual(rec.body)
    await waitForPendingPasswordResets()
    const code = lastLoggedCode('Código de recuperação de senha', 4)
    const wrongCode = code === '000000' ? '111111' : '000000'
    expect((await request(app).post('/v1/change-password').send({ email: MAIL.admin, code: wrongCode, newPassword: 'NovaDoTitular#2026' })).status).toBe(401)
    const ok = await request(app).post('/v1/change-password').send({ email: MAIL.admin, code, newPassword: 'NovaDoTitular#2026' })
    expect(ok.status).toBe(200)
    expect(ok.body).toEqual({ ok: true })
    const c = await cred(4)
    expect(c.password_author_role).toBe('T')
    expect(c.password_set_at).not.toBeNull()
    // nada de dual-write: o tb_user central nunca é escrito
    expect(await one(`SELECT password, password_set_at, password_author_role FROM \`${CENTRAL}\`.tb_user WHERE id = 4`))
      .toEqual({ password: null, password_set_at: null, password_author_role: null })
    expect((await request(app).post('/v1/change-password').send({ email: MAIL.admin, code, newPassword: 'OutraNova#2026x' })).status).toBe(401)   // usado
    expect((await login(MAIL.admin, PW.admin)).status).toBe(401)
    const after = await login(MAIL.admin, 'NovaDoTitular#2026')
    expect(after.status).toBe(200)
    expect(after.body.select).toBe(true)                     // o convite foi aceito: agora são dois vínculos
    expect(after.body.pendingInvitesNeedOwnPassword).toBeUndefined()
    expect((await one(`SELECT active FROM \`${CENTRAL}\`.tb_institution_has_user WHERE tb_user_id = 4 AND tb_institution_id = 2`)).active).toBe('S')
  })
})

describe('"minha senha" (D-UC7/D-UC18)', () => {
  it('senha atual errada conta como falha (422); certa emite o código; a troca grava papel T', async () => {
    const first = await login(MAIL.multi, PW.multi)
    const sel = await request(app).post('/v1/select-institution').set('Authorization', `Bearer ${first.body.selectionToken}`).send({ institutionId: 1 })
    const auth = `Bearer ${sel.body.token}`
    const failuresBefore = Number((await one(`SELECT COUNT(*) AS n FROM \`${AUTH}\`.tb_user_login_failure WHERE tb_user_id = 3`)).n)
    const bad = await request(app).post('/v1/my-password/code').set('Authorization', auth).send({ currentPassword: 'Errada#Atual99' })
    expect(bad.status).toBe(422)
    expect(bad.body.code).toBe('MY_PASSWORD_REFUSED')
    expect(Number((await one(`SELECT COUNT(*) AS n FROM \`${AUTH}\`.tb_user_login_failure WHERE tb_user_id = 3`)).n)).toBe(failuresBefore + 1)

    const good = await request(app).post('/v1/my-password/code').set('Authorization', auth).send({ currentPassword: PW.multi })
    expect(good.status).toBe(202)
    await waitForPendingPasswordResets()
    const code = lastLoggedCode('Código da minha senha', 3)
    // um token de SELEÇÃO aberto antes da troca (o invasor que pegou a senha antiga) — e o relógio passa do segundo do `iat` (D-EA7: iat = T vale)
    const oldSelection = (await login(MAIL.multi, PW.multi)).body.selectionToken
    await new Promise(r => setTimeout(r, 1100))
    const changed = await request(app).post('/v1/my-password').set('Authorization', auth).send({ code, newPassword: 'MinhaNova#Senha2026' })
    expect(changed.status).toBe(200)
    expect(changed.body).toEqual({ ok: true, reauth: true })
    const c = await cred(3)
    expect(c.password_author_role).toBe('T')
    // gates do P3 (M1): a troca DERRUBA as sessões antigas já agora — a sessão viva confere o instante da CREDENCIAL (sem dual-write no central)
    const oldFinal = await request(app).post('/v1/switch-institution').set('Authorization', auth).send({ institutionId: 1 })
    expect(oldFinal.status).toBe(401)
    expect(oldFinal.body.code).toBe('SESSION_REVOKED')
    const oldSel = await request(app).post('/v1/select-institution').set('Authorization', `Bearer ${oldSelection}`).send({ institutionId: 1 })
    expect(oldSel.status).toBe(401)
    expect(oldSel.body.code).toBe('SESSION_REVOKED')
    expect((await one(`SELECT password_set_at FROM \`${CENTRAL}\`.tb_user WHERE id = 3`)).password_set_at).toBeNull()   // nada de dual-write
    const fresh = await login(MAIL.multi, 'MinhaNova#Senha2026')
    expect(fresh.status).toBe(200)
    const sel2 = await request(app).post('/v1/select-institution').set('Authorization', `Bearer ${fresh.body.selectionToken}`).send({ institutionId: 1 })
    expect(sel2.status).toBe(200)                            // a sessão nova vale
  })

  it('credencial excluída: a sessão aberta cai (adversarial do P3, B2)', async () => {
    const res = await login(MAIL.multi, 'MinhaNova#Senha2026')
    const sel = await request(app).post('/v1/select-institution').set('Authorization', `Bearer ${res.body.selectionToken}`).send({ institutionId: 1 })
    expect(sel.status).toBe(200)
    await root.query(`UPDATE \`${AUTH}\`.tb_user_credential SET deleted = 'S' WHERE tb_user_id = 3`)
    try {
      const r = await request(app).post('/v1/switch-institution').set('Authorization', `Bearer ${sel.body.token}`).send({ institutionId: 2 })
      expect(r.status).toBe(401)
      expect(r.body.code).toBe('SESSION_REVOKED')
    } finally {
      await root.query(`UPDATE \`${AUTH}\`.tb_user_credential SET deleted = 'N' WHERE tb_user_id = 3`)
    }
  })
})

describe('script do Super (D-PV46)', () => {
  const run = (args: string[]) => execFileSync(process.execPath, [path.join(ROOT_DIR, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
    'scripts/reset-super-password.ts', ...args], { cwd: ROOT_DIR, env: { ...process.env }, encoding: 'utf8', timeout: 90_000 })

  it('ensaio: lista o Super e não grava nada', async () => {
    const before = await cred(1)
    const out = run([])
    expect(out).toMatch(/Supers vivos na institution da Setes: 1/)
    expect(out).toMatch(/ENSAIO — nada gravado\. Alvo: Super id=1/)
    expect((await cred(1)).password_hash).toBe(before.password_hash)
  })

  it('--vai: grava a credencial com papel O, imprime a senha UMA vez, e ela entra', async () => {
    const out = run(['--vai'])
    const printed = out.match(/^ {5}(\S{16})$/gm) ?? []
    expect(printed).toHaveLength(1)
    const password = String(printed[0]).trim()
    const c = await cred(1)
    expect(c.password_author_role).toBe('O')
    expect(c.password_hash).toMatch(/^scrypt\$/)
    expect((await login(MAIL.super, PW.super)).status).toBe(401)
    const res = await login(MAIL.super, password)
    expect(res.status).toBe(200)
    expect(res.body.context).toEqual({ profile: 'super' })
    expect(await one(`SELECT password FROM \`${CENTRAL}\`.tb_user WHERE id = 1`)).toEqual({ password: null })
  })
})
