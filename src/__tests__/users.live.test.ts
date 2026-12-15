import 'dotenv/config'
import crypto from 'crypto'
import mysql, { Connection } from 'mysql2/promise'
import { AuthDbConfig } from '../db/config'
import { runMigrations } from '../db/migrations'
import { endPool, setPool } from '../db/connection'
import * as mailer from '../mail/mailer'
import { waitForPendingInviteNotices } from '../link/invite-notice'
import {
  admitByEmail, admitActor, editUser, saveInstitutionLinks, withdrawUserInvite, fetchUsers, UserScope,
} from '../users/users.service'
import { writeCutoverFact } from '../test-setup/live-accounts'

/**
 * auth-api:AUTH.E2.P4, mudança 9 — o `admitUser` e o vínculo AO VIVO, em DESCARTÁVEIS (nunca `setes_central` real):
 *   - central falso `auth_api_adv_p4u_<tag>_central` com a ESTRUTURA de `tb_user`, `tb_entity`, `tb_institution`,
 *     `tb_institution_has_user` (os 4 CHECKs do script 75 vêm junto no LIKE), `tb_entity_has_mailing` e `tb_mailing`;
 *   - a casa `auth_api_adv_p4u_<tag>` pelas migrations (a credencial — D-AU5).
 * A conta administrativa da suíte faz o papel do serviço (o GRANT por coluna é do `test:grants`) e, uma vez, o do ATO (grava o fato).
 * Prova: sem o fato, 409 e nada gravado; o convite (e as recusas do super, do perfil e do estabelecimento); 409 ACTOR_REQUIRED sem gravar;
 * credencial + vínculo aceito; D-AU33 (ator com vínculo de outro cliente, do sync, com credencial, e-mail diferente → 404 e nada gravado);
 * 409 na 2ª credencial; o aviso vai ao `login_email` da credencial; o "ativo" do vínculo e a 1ª senha; a retirada; os CHECKs do 75 aceitam
 * o que o escritor grava.
 */
jest.setTimeout(60_000)

const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
const host = process.env.DB_HOST ?? '127.0.0.1'
const port = Number(process.env.DB_PORT ?? 3306)
const tag = crypto.randomBytes(3).toString('hex')
const CENTRAL = `auth_api_adv_p4u_${tag}_central`
const AUTH = `auth_api_adv_p4u_${tag}`
const cfg = (database: string): AuthDbConfig => ({ host, port, user: admin.user, password: admin.password, database })
const TABLES = ['tb_user', 'tb_entity', 'tb_institution', 'tb_institution_has_user', 'tb_entity_has_mailing', 'tb_mailing']
const SUPER: UserScope = { isSuper: true, institutionId: 1, schemaName: 'setes_adv_setes', userId: 101 }
const ADMIN7: UserScope = { isSuper: false, institutionId: 7, schemaName: 'setes_adv_acme', userId: 130 }
const PW = 'Frase longa e boa 9'

let root: Connection
const savedEnv: Record<string, string | undefined> = {}
const rows = async (sql: string, params: unknown[] = []) => (await root.query<any[]>(sql, params))[0]
const C = (t: string) => `\`${CENTRAL}\`.\`${t}\``
const links = (userId: number) => rows(`SELECT tb_institution_id AS inst, kind, active, deleted, tb_user_inviter_id AS inviter,
  invited_at IS NOT NULL AS invited, accepted_at IS NOT NULL AS accepted, invite_withdrawn_at IS NOT NULL AS withdrawn
  FROM ${C('tb_institution_has_user')} WHERE tb_user_id = ? ORDER BY 1`, [userId])
const credential = (userId: number) => rows(`SELECT login_email, password_author_role, password_set_at IS NOT NULL AS hasSetAt
  FROM \`${AUTH}\`.tb_user_credential WHERE tb_user_id = ?`, [userId])
const errOf = (p: Promise<unknown>) => p.then(() => null, (e: any) => ({ status: e?.statusCode, code: e?.code }))

/** O ATOR como o setes-api o cria: pessoa + `tb_user` + o e-mail do grupo LOGIN (2). */
async function actor(id: number, email: string | null, name = `Pessoa ${id}`): Promise<void> {
  const now = '2026-12-12 10:00:00'
  await root.query(`INSERT INTO ${C('tb_entity')} (id, name_company, nick_trade, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, [id, name, name, now, now])
  await root.query(`INSERT INTO ${C('tb_user')} (id, active, created_at, updated_at) VALUES (?, 'S', ?, ?)`, [id, now, now])
  if (email) {
    await root.query(`INSERT INTO ${C('tb_mailing')} (id, email, created_at, updated_at) VALUES (?, ?, ?, ?)`, [id, email, now, now])
    await root.query(`INSERT INTO ${C('tb_entity_has_mailing')} (tb_entity_id, tb_mailing_id, tb_mailing_group_id, created_at, updated_at)
      VALUES (?, ?, 2, ?, ?)`, [id, id, now, now])
  }
}

beforeAll(async () => {
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente no .env')
  root = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, dateStrings: true, charset: 'utf8mb4' })
  await root.query(`CREATE DATABASE \`${CENTRAL}\` CHARACTER SET utf8mb4`)
  for (const t of TABLES) await root.query(`CREATE TABLE ${C(t)} LIKE \`setes_central\`.\`${t}\``)   // só a ESTRUTURA (com os CHECKs)
  await runMigrations(cfg(AUTH))
  const now = '2026-12-12 10:00:00'
  for (const [id, schema, name] of [[1, 'setes_adv_setes', 'Setes'], [7, 'setes_adv_acme', 'Acme'], [9, 'setes_adv_beta', 'Beta']] as const) {
    await root.query(`INSERT INTO ${C('tb_entity')} (id, name_company, nick_trade, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, [id, name, name, now, now])
    await root.query(`INSERT INTO ${C('tb_institution')} (id, schema_name, source_kind, active, deleted) VALUES (?, ?, 'W', 'S', 'N')`, [id, schema])
  }
  // os operadores (o Super e o admin da Acme) e uma conta de super para a D-UC17
  // (ids de ATOR ≠ ids de estabelecimento: a pessoa e o estabelecimento são a mesma `tb_entity`)
  for (const [id, email] of [[101, 'super@adv.test'], [130, 'admin@adv.test'], [102, 'outro.super@adv.test']] as const) await actor(id, email)
  await root.query(`INSERT INTO ${C('tb_institution_has_user')} (tb_institution_id, tb_user_id, kind, active, created_at, updated_at)
    VALUES (1, 101, 'super', 'S', ?, ?), (7, 130, 'admin', 'S', ?, ?), (1, 102, 'super', 'N', ?, ?)`, [now, now, now, now, now, now])
  await root.query(`INSERT INTO \`${AUTH}\`.tb_user_credential (tb_user_id, login_email, password_hash, created_at)
    VALUES (102, 'outro.super@adv.test', '827CCB0EEA8A706C4C34A16891F84E7B', UTC_TIMESTAMP())`)
  for (const [k, v] of Object.entries({
    DB_HOST: host, DB_PORT: String(port), DB_USER: admin.user, DB_PASSWORD: admin.password, AUTH_DB_NAME: AUTH, AUTH_CENTRAL_DB: CENTRAL, NODE_ENV: 'test',
  })) { savedEnv[k] = process.env[k]; process.env[k] = v }
  setPool(null)
})

afterAll(async () => {
  await waitForPendingInviteNotices()
  await endPool()
  for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  for (const db of [AUTH, CENTRAL]) {
    if (!/^auth_api_adv_p4u_[0-9a-f]{6}(_central)?$/.test(db)) throw new Error(`recusa apagar ${db}`)
    await root.query(`DROP DATABASE IF EXISTS \`${db}\``)
  }
  await root.end()
})

describe('o admitUser e o vínculo ao vivo (central falso)', () => {
  it('sem o fato da janela: 409 ACCESS_WRITE_CUTOVER_PENDING e nada gravado; depois o ATO grava o fato', async () => {
    await actor(80, 'ana@adv.test')
    expect(await errOf(admitActor(ADMIN7, { userId: 80, email: 'ana@adv.test', password: PW })))
      .toEqual({ status: 409, code: 'ACCESS_WRITE_CUTOVER_PENDING' })
    expect(await credential(80)).toEqual([])
    expect(await links(80)).toEqual([])
    await writeCutoverFact(AUTH)   // o ATO, uma vez — pela conta de migração (a 004)
  })

  it('1ª chamada com e-mail novo → 409 ACTOR_REQUIRED sem gravar; 2ª chamada → credencial (papel A) + vínculo ACEITO (D-UC14)', async () => {
    expect(await errOf(admitByEmail(ADMIN7, { email: 'ana@adv.test' }))).toEqual({ status: 409, code: 'ACTOR_REQUIRED' })
    expect(await links(80)).toEqual([])
    expect(await admitActor(ADMIN7, { userId: 80, email: 'Ana@Adv.test', password: PW, kind: 'user' })).toEqual({ outcome: 'admitted', userId: 80 })
    expect(await credential(80)).toEqual([{ login_email: 'Ana@Adv.test', password_author_role: 'A', hasSetAt: 1 }])
    expect(await links(80)).toEqual([{ inst: 7, kind: 'user', active: 'S', deleted: 'N', inviter: 130, invited: 1, accepted: 1, withdrawn: 0 }])
  })

  it('a 2ª vez (ator agora com credencial e vínculo) → 404 (D-AU33); na corrida, um só grava (o outro: 404 pela leitura travante ou 409)', async () => {
    expect(await errOf(admitActor(ADMIN7, { userId: 80, email: 'ana@adv.test', password: PW }))).toEqual({ status: 404, code: 'NOT_FOUND' })
    await actor(81, 'bia@adv.test')
    const race = await Promise.all([1, 2].map(() => errOf(admitActor(SUPER, { userId: 81, email: 'bia@adv.test', password: PW, institutionId: 7 }))))
    expect(race.filter(r => r === null).length).toBe(1)
    // a leitura da virgindade TRAVA (gate socrático 2026-12-13): o 2º espera o COMMIT do 1º e vê o ator já admitido (404); se os dois
    // passarem da leitura juntos, o INSERT puro da credencial recusa (409) — nos dois casos, uma credencial e um vínculo só
    expect([404, 409]).toContain(race.find(r => r !== null)?.status)
    expect((await credential(81)).length).toBe(1)
    expect((await links(81)).length).toBe(1)
  })

  it('D-AU33: ator com vínculo de outro cliente, ator do sync, ator com credencial e e-mail diferente → 404 e nada gravado', async () => {
    const now = '2026-12-12 10:00:00'
    await actor(82, 'cris@adv.test')
    await root.query(`INSERT INTO ${C('tb_institution_has_user')} (tb_institution_id, tb_user_id, kind, active, created_at, updated_at)
      VALUES (9, 82, 'user', 'S', ?, ?)`, [now, now])
    await actor(83, 'dani@adv.test')
    await root.query(`INSERT INTO ${C('tb_institution_has_user')} (tb_institution_id, tb_user_id, kind, active, created_at, updated_at)
      VALUES (9, 83, 'SYNC', 'S', ?, ?)`, [now, now])
    await actor(84, 'edu@adv.test')
    await root.query(`INSERT INTO \`${AUTH}\`.tb_user_credential (tb_user_id, login_email, password_hash, created_at)
      VALUES (84, 'edu@adv.test', '827CCB0EEA8A706C4C34A16891F84E7B', UTC_TIMESTAMP())`)
    await actor(85, 'fabi@adv.test')
    for (const [id, email] of [[82, 'cris@adv.test'], [83, 'dani@adv.test'], [84, 'edu@adv.test'], [85, 'outra@adv.test'], [999, 'x@adv.test']] as const) {
      expect([id, await errOf(admitActor(ADMIN7, { userId: id, email, password: PW }))]).toEqual([id, { status: 404, code: 'NOT_FOUND' }])
    }
    for (const id of [82, 83, 85]) expect([id, await credential(id)]).toEqual([id, []])
    expect((await links(85))).toEqual([])
    expect((await links(82)).map((l: any) => l.inst)).toEqual([9])
  })

  it('o convite: e-mail que já é login vira vínculo PENDENTE (os CHECKs do 75 aceitam), com o aviso ao login_email da credencial', async () => {
    const sent: string[] = []
    const spy = jest.spyOn(mailer, 'sendMail').mockImplementation(async msg => { sent.push(msg.to) })
    try {
      expect(await admitByEmail(SUPER, { email: 'ANA@adv.test', institutionId: 9 })).toEqual({ outcome: 'invited', userId: 80, invite: 'pending' })
      await waitForPendingInviteNotices()
      expect(sent).toEqual(['Ana@Adv.test'])
      expect((await links(80)).find((l: any) => l.inst === 9)).toEqual(
        { inst: 9, kind: 'user', active: 'N', deleted: 'N', inviter: 101, invited: 1, accepted: 0, withdrawn: 0 })
      // já pendente: nada muda, sem novo aviso
      expect(await admitByEmail(SUPER, { email: 'ana@adv.test', institutionId: 9 })).toMatchObject({ outcome: 'invited' })
      await waitForPendingInviteNotices()
      expect(sent.length).toBe(1)
    } finally { spy.mockRestore() }
  })

  it('as recusas: perfil (A-UC3), super por cliente (D-UC17), sem estabelecimento, onboarding com conta de super (D-UC22), já vinculado', async () => {
    expect(await errOf(admitByEmail(ADMIN7, { email: 'bia@adv.test', kind: 'admin' }))).toEqual({ status: 400, code: 'INVITE_PROFILE_USER_ONLY' })
    expect(await errOf(admitByEmail(ADMIN7, { email: 'outro.super@adv.test' }))).toEqual({ status: 409, code: undefined })
    expect(await errOf(admitByEmail(SUPER, { email: 'bia@adv.test' }))).toEqual({ status: 409, code: undefined })
    expect(await errOf(admitByEmail(SUPER, { email: 'outro.super@adv.test', institutionId: 9, kind: 'admin', onboarding: true })))
      .toEqual({ status: 409, code: undefined })
    expect(await errOf(admitByEmail(ADMIN7, { email: 'bia@adv.test' }))).toEqual({ status: 409, code: 'USER_ALREADY_LINKED' })
    expect((await links(102)).length).toBe(1)
  })

  it('a retirada (D-UC15) e o "ativo" do vínculo: o pendente não ativa pelo cadastro (A-UC8); retirado, o convite renova', async () => {
    expect(await errOf(editUser(SUPER, 80, { active: 'S', institutionId: 9 }))).toEqual({ status: 409, code: 'INVITE_PENDING' })
    await withdrawUserInvite(SUPER, 80, 9)
    expect((await links(80)).find((l: any) => l.inst === 9)).toMatchObject({ active: 'N', withdrawn: 1, accepted: 0 })
    expect(await errOf(withdrawUserInvite(SUPER, 80, 9))).toEqual({ status: 409, code: 'INVITE_NOT_PENDING' })
    expect(await admitByEmail(SUPER, { email: 'ana@adv.test', institutionId: 9 })).toMatchObject({ outcome: 'invited' })
    expect((await links(80)).find((l: any) => l.inst === 9)).toMatchObject({ active: 'N', withdrawn: 0, invited: 1 })
    await editUser(ADMIN7, 80, { active: 'N' })
    expect((await links(80)).find((l: any) => l.inst === 7)).toMatchObject({ active: 'N' })
    await editUser(ADMIN7, 80, { active: 'S' })
    expect((await links(80)).find((l: any) => l.inst === 7)).toMatchObject({ active: 'S' })
  })

  it('A-PV23: o ator do sync (sem credencial) recebe a 1ª senha com o e-mail do cadastro; a 2ª vez → 409 PASSWORD_OWNER_ONLY', async () => {
    expect(await errOf(editUser(SUPER, 83, { password: PW, email: 'outra@adv.test' }))).toEqual({ status: 409, code: 'LOGIN_EMAIL_IMMUTABLE' })
    await editUser(SUPER, 83, { password: PW, email: 'dani@adv.test' })
    expect(await credential(83)).toEqual([{ login_email: 'dani@adv.test', password_author_role: 'A', hasSetAt: 1 }])
    expect(await errOf(editUser(SUPER, 83, { password: PW, email: 'dani@adv.test' }))).toEqual({ status: 409, code: 'PASSWORD_OWNER_ONLY' })
  })

  it('D-UC16: o Super sincroniza os vínculos — o novo nasce convite; fora da lista, o pendente é RETIRADO e o aceito inativa', async () => {
    await saveInstitutionLinks(SUPER, 81, [{ institutionId: 9, kind: 'admin' }])
    expect(await links(81)).toEqual([
      { inst: 7, kind: 'user', active: 'N', deleted: 'N', inviter: 101, invited: 1, accepted: 1, withdrawn: 0 },
      { inst: 9, kind: 'admin', active: 'N', deleted: 'N', inviter: 101, invited: 1, accepted: 0, withdrawn: 0 },
    ])
    await saveInstitutionLinks(SUPER, 81, [])
    expect((await links(81)).find((l: any) => l.inst === 9)).toMatchObject({ withdrawn: 1, active: 'N' })
  })

  it('a lista do admin: só o próprio estabelecimento; o e-mail é o da CREDENCIAL; o nome do convite nunca aceito não sai (A-UC4)', async () => {
    const q = { filter: '', page: 1, pageSize: 50, offset: 0, criteria: { sql: '', params: [], applied: [] } } as any
    const mine = await fetchUsers(ADMIN7, q, null)
    expect(mine.rows.map(r => r.id).sort((a, b) => a - b)).toEqual([80, 81, 130])
    expect(mine.rows.find(r => r.id === 80)?.email).toBe('Ana@Adv.test')
    const beta = await fetchUsers(SUPER, q, 9)
    expect(beta.rows.find(r => r.id === 80)).toMatchObject({ name: null, invite: 'pending' })
  })
})
