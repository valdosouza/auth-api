/// <reference types="jest" />
// auth-api:AUTH.E2.P4, mudança 9 da ficha: o VÍNCULO, o CONVITE e a CREDENCIAL nascida pelo admin (o `admitUser`). Porto, sobre os
// repositórios dublados, de `setes-api src/__tests__/` @ aa94dc0:
//   - `users.test.ts` (createUser → admitUser, fetchUsers, editUser, saveInstitutionLinks — a parte de privilégios é da mudança 10);
//   - `conv-e2-p2-intercept.test.ts` (o e-mail que já é login vira convite; A-UC3; D-UC17; o novo → ACTOR_REQUIRED nesta casa);
//   - `conv-e2-p2-links-withdraw.test.ts` (D-UC16 e a retirada D-UC15);
//   - `conv-e2-p2-secrecy.test.ts` (A-UC8 e A-UC4 — o A-UC7, o NOME, fica no setes-api: a pessoa é dele);
//   - `conv-e2-p2-invite-notice.test.ts` (o aviso depois do COMMIT, ao e-mail de LOGIN da credencial);
//   - `conv-e2-p6-group-barrier.test.ts` (o par (institution, usuário) — no escritor do vínculo);
//   - a criação de `users-d-pv48-d-pv58.test.ts` (D-PV48 e a 1ª senha A-PV23 — aqui pelo INSERT puro da credencial);
//   - o 1º admin (D-UC22) de `onboarding.test.ts` (o `onboarding: true` do Super);
//   - os blocos (3), (4) e (5) de `adversarial-pv11-gate.test.ts` que tocam a conta: o super pela porta do cliente, usuário de outra
//     institution (404 sem vazar), o corpo (`.strict()` — nada além do contrato).
jest.mock('../users/users.repository', () => ({
  ...jest.requireActual('../users/users.repository'),
  listUsers: jest.fn(), listInstitutionLookup: jest.fn(), getUser: jest.fn(), userExists: jest.fn(), findLoginEmailOwner: jest.fn(),
  hasCredentialRow: jest.fn(), loginMailingEmail: jest.fn(), countAllLinks: jest.fn(), listInstitutionLinks: jest.fn(),
  findInstitutionSchema: jest.fn(), userLinkedToInstitution: jest.fn(),
}))
jest.mock('../link/link.repository')
jest.mock('../credential/credential.repository')
jest.mock('../link/invite', () => ({ ...jest.requireActual('../link/invite'), listUserLinks: jest.fn(), hasSuperLink: jest.fn(), findInviteNoticeData: jest.fn() }))
jest.mock('../link/invite-notice', () => ({ ...jest.requireActual('../link/invite-notice'), notifyInvite: jest.fn() }))
jest.mock('../access-write/with-access-write', () => ({ ...jest.requireActual('../access-write/with-access-write'), withAccessWrite: jest.fn() }))
jest.mock('../credential/password', () => ({ ...jest.requireActual('../credential/password'), hashPassword: jest.fn(async (p: string) => `HASH(${p})`) }))
jest.mock('../field-config', () => ({ assertClientRequired: jest.fn() }))

import fs from 'fs'
import path from 'path'
import express, { NextFunction, Request, Response } from 'express'
import request from 'supertest'
import * as repo from '../users/users.repository'
import * as linkRepo from '../link/link.repository'
import * as cred from '../credential/credential.repository'
import * as invite from '../link/invite'
import * as notice from '../link/invite-notice'
import { withAccessWrite, cutoverPendingError } from '../access-write/with-access-write'
import { HttpError } from '../http/errors'
import { adminGuard } from '../http/guards'
import usersRoutes from '../users/users.routes'
import {
  admitByEmail, admitActor, editUser, fetchUsers, fetchUser, saveInstitutionLinks, fetchInstitutionLinks, withdrawUserInvite,
  userSearchCriteriaFor, fetchInstitutionLookup, UserScope,
} from '../users/users.service'

const m = (f: unknown) => f as jest.Mock
const SUPER: UserScope = { isSuper: true, institutionId: 1, schemaName: 'setes_setes', userId: 1 }
const ADMIN: UserScope = { isSuper: false, institutionId: 7, schemaName: 'setes_acme', userId: 30 }
const conn = { query: jest.fn() }
let cutover: boolean
const link = (o: Partial<invite.UserLink>): invite.UserLink =>
  ({ institutionId: 7, kind: 'user', alive: true, deleted: false, invite: 'accepted', creator: true, ...o })

beforeEach(() => {
  jest.clearAllMocks()
  cutover = true
  m(withAccessWrite).mockImplementation(async (fn: (c: unknown) => Promise<unknown>) => {
    if (!cutover) throw cutoverPendingError()
    return fn(conn)
  })
  m(repo.findInstitutionSchema).mockResolvedValue('setes_acme')
  m(repo.userExists).mockResolvedValue(true)
  m(repo.hasCredentialRow).mockResolvedValue(false)
  m(repo.countAllLinks).mockResolvedValue(0)
  m(repo.loginMailingEmail).mockResolvedValue('Ana@Acme.com.br')
  m(repo.findLoginEmailOwner).mockResolvedValue(null)
  m(invite.hasSuperLink).mockResolvedValue(false)
  m(invite.listUserLinks).mockResolvedValue([])
  m(linkRepo.inviteToInstitution).mockResolvedValue('invited')
  m(linkRepo.setInstitutionLinks).mockResolvedValue([])
})

const writes = () => [cred.insertAdminCredential, linkRepo.inviteToInstitution, linkRepo.insertAcceptedLink, linkRepo.setLinkActive,
  linkRepo.withdrawInvite, linkRepo.setInstitutionLinks].flatMap(f => m(f).mock.calls)
const nothingWritten = () => expect(writes()).toEqual([])

describe('admitUser — 1ª chamada: o e-mail (D-UC4)', () => {
  it('e-mail novo → 409 ACTOR_REQUIRED, nada gravado nem avisado (o setes-api cria o ator e faz a 2ª chamada)', async () => {
    const err = await admitByEmail(ADMIN, { email: 'nova@acme.com.br' }).catch(e => e)
    expect([err.statusCode, err.code, err.fields[0].field]).toEqual([409, 'ACTOR_REQUIRED', 'email'])
    nothingWritten()
    expect(notice.notifyInvite).not.toHaveBeenCalled()
  })
  it('e-mail que já é login vira convite pendente no estabelecimento do JWT, perfil user, convidante = quem opera; o aviso sai depois', async () => {
    m(repo.findLoginEmailOwner).mockResolvedValue(55)
    expect(await admitByEmail(ADMIN, { email: 'ana@acme.com.br', institutionId: 99 })).toEqual({ outcome: 'invited', userId: 55, invite: 'pending' })
    expect(m(linkRepo.inviteToInstitution).mock.calls).toEqual([[conn, 55, 7, 'user', 30]])
    expect(m(notice.notifyInvite).mock.calls).toEqual([[55, 7]])
    expect(cred.insertAdminCredential).not.toHaveBeenCalled()
  })
  it('convite já pendente não reenvia o aviso; renovado avisa de novo', async () => {
    m(repo.findLoginEmailOwner).mockResolvedValue(55)
    m(linkRepo.inviteToInstitution).mockResolvedValueOnce('already-pending').mockResolvedValueOnce('reinvited')
    await admitByEmail(ADMIN, { email: 'ana@acme.com.br' })
    expect(notice.notifyInvite).not.toHaveBeenCalled()
    await admitByEmail(ADMIN, { email: 'ana@acme.com.br' })
    expect(notice.notifyInvite).toHaveBeenCalledTimes(1)
  })
  it("A-UC3: quem intercepta não escolhe Administrador (400 INVITE_PROFILE_USER_ONLY); 'super' por quem não é super → 400 no campo", async () => {
    m(repo.findLoginEmailOwner).mockResolvedValue(55)
    const a = await admitByEmail(ADMIN, { email: 'ana@acme.com.br', kind: 'admin' }).catch(e => e)
    expect([a.statusCode, a.code]).toEqual([400, 'INVITE_PROFILE_USER_ONLY'])
    const s = await admitByEmail(ADMIN, { email: 'ana@acme.com.br', kind: 'super' }).catch(e => e)
    expect([s.statusCode, s.fields[0].field]).toEqual([400, 'kind'])
    nothingWritten()
  })
  it('D-UC17/D-UC20: a conta com vínculo de super não é interceptada pelo cliente — 409 genérico, nada gravado', async () => {
    m(repo.findLoginEmailOwner).mockResolvedValue(2)
    m(invite.hasSuperLink).mockResolvedValue(true)
    const err = await admitByEmail(ADMIN, { email: 'super@setes.com.br' }).catch(e => e)
    expect([err.statusCode, err.message]).toEqual([409, 'E-mail já usado como login de outro usuário'])
    nothingWritten()
  })
  it('D-UC16: o Super também passa pelo convite e escolhe o perfil — inclusive admin; sem estabelecimento, 409 (nada a interceptar)', async () => {
    m(repo.findLoginEmailOwner).mockResolvedValue(55)
    await admitByEmail(SUPER, { email: 'ana@acme.com.br', institutionId: 7, kind: 'admin' })
    expect(m(linkRepo.inviteToInstitution).mock.calls[0]).toEqual([conn, 55, 7, 'admin', 1])
    jest.clearAllMocks()
    m(repo.findLoginEmailOwner).mockResolvedValue(55)
    expect((await admitByEmail(SUPER, { email: 'ana@acme.com.br' }).catch(e => e)).statusCode).toBe(409)
    nothingWritten()
  })
  it('D-UC22: no onboarding (1º admin) a conta de SUPER → 409 genérico ANTES de qualquer escrita; o onboarding é só do Super', async () => {
    m(repo.findLoginEmailOwner).mockResolvedValue(2)
    m(invite.hasSuperLink).mockResolvedValue(true)
    const err = await admitByEmail(SUPER, { email: 'super@setes.com.br', institutionId: 7, kind: 'admin', onboarding: true }).catch(e => e)
    expect([err.statusCode, err.fields[0].field]).toEqual([409, 'admin.email'])
    expect((await admitByEmail(ADMIN, { email: 'x@acme.com.br', onboarding: true }).catch(e => e)).statusCode).toBe(403)
    nothingWritten()
  })
  it('o vínculo que já existe passa adiante o 409 do escritor (USER_ALREADY_LINKED); sem o fato → 409 da janela', async () => {
    m(repo.findLoginEmailOwner).mockResolvedValue(55)
    m(linkRepo.inviteToInstitution).mockRejectedValueOnce(new HttpError(409, 'já', [], 'USER_ALREADY_LINKED'))
    expect((await admitByEmail(ADMIN, { email: 'ana@acme.com.br' }).catch(e => e)).code).toBe('USER_ALREADY_LINKED')
    cutover = false
    expect((await admitByEmail(ADMIN, { email: 'ana@acme.com.br' }).catch(e => e)).code).toBe('ACCESS_WRITE_CUTOVER_PENDING')
    expect(notice.notifyInvite).not.toHaveBeenCalled()
  })
})

describe('admitUser — 2ª chamada: credencial + vínculo aceito (D-UC14) só para ator VIRGEM (D-AU33)', () => {
  const input = { userId: 80, email: 'ana@ACME.com.br', password: 'frase longa e boa 9', kind: 'admin' as const }
  it('ator virgem: a credencial (o e-mail da chamada; o do cadastro só se compara, sem caixa), hash calculado ANTES da transação) e o vínculo aceito, na MESMA withAccessWrite', async () => {
    expect(await admitActor(SUPER, { ...input, institutionId: 7 })).toEqual({ outcome: 'admitted', userId: 80 })
    expect(m(cred.insertAdminCredential).mock.calls).toEqual([[conn, 80, 'ana@ACME.com.br', 'HASH(frase longa e boa 9)']])
    expect(m(linkRepo.insertAcceptedLink).mock.calls).toEqual([[conn, 80, 7, 'admin', 1]])
    expect(withAccessWrite).toHaveBeenCalledTimes(1)
    // as conferências da D-AU33 leem pela conexão da transação
    for (const f of [repo.userExists, repo.hasCredentialRow, repo.countAllLinks, repo.loginMailingEmail]) expect(m(f).mock.calls[0][1]).toBe(conn)
  })
  it('o admin do cliente tem o alvo FORÇADO ao JWT', async () => {
    await admitActor(ADMIN, { ...input, kind: 'user', institutionId: 99 })
    expect(m(linkRepo.insertAcceptedLink).mock.calls[0]).toEqual([conn, 80, 7, 'user', 30])
  })
  it.each([
    ['ator excluído/inexistente', () => m(repo.userExists).mockResolvedValue(false)],
    ['ator com credencial', () => m(repo.hasCredentialRow).mockResolvedValue(true)],
    ['ator com vínculo de outro cliente (ou do sync, ou retirado)', () => m(repo.countAllLinks).mockResolvedValue(1)],
    ['e-mail de login do cadastro diferente', () => m(repo.loginMailingEmail).mockResolvedValue('outra@acme.com.br')],
    ['sem e-mail de login no cadastro', () => m(repo.loginMailingEmail).mockResolvedValue(null)],
  ])('D-AU33: %s → 404 sem dizer qual condição falhou, nada gravado', async (_n, arrange) => {
    arrange()
    const err = await admitActor(SUPER, { ...input, institutionId: 7 }).catch(e => e)
    expect([err.statusCode, err.message]).toEqual([404, 'Usuário não encontrado'])
    nothingWritten()
  })
  it('a 2ª credencial (corrida) → o 409 do INSERT puro passa adiante', async () => {
    m(cred.insertAdminCredential).mockRejectedValueOnce(new HttpError(409, 'existe', [], 'PASSWORD_OWNER_ONLY'))
    expect((await admitActor(SUPER, { ...input, institutionId: 7 }).catch(e => e)).statusCode).toBe(409)
    expect(linkRepo.insertAcceptedLink).not.toHaveBeenCalled()
  })
  it("'super' por quem não é super → 400; super sem estabelecimento → 400; estabelecimento inexistente → 404 — antes do hash", async () => {
    expect((await admitActor(ADMIN, { ...input, kind: 'super' }).catch(e => e)).statusCode).toBe(400)
    expect((await admitActor(SUPER, { ...input }).catch(e => e)).fields[0].field).toBe('institutionId')
    m(repo.findInstitutionSchema).mockResolvedValue(null)
    expect((await admitActor(SUPER, { ...input, institutionId: 99 }).catch(e => e)).statusCode).toBe(404)
    nothingWritten()
  })
})

describe('editUser — o "ativo" do vínculo e a 1ª senha (D-PV19, D-PV12, A-UC8, D-PV48, A-PV23)', () => {
  beforeEach(() => {
    m(repo.getUser).mockResolvedValue({ id: 40, email: 'ana@acme.com.br', hasCredential: true })
    m(invite.listUserLinks).mockResolvedValue([link({})])
  })
  it('o ativo vai ao vínculo do estabelecimento alvo (admin: o do JWT), dentro de withAccessWrite', async () => {
    await editUser(ADMIN, 40, { active: 'N', institutionId: 99 })
    expect(m(linkRepo.setLinkActive).mock.calls).toEqual([[conn, 40, 7, 'N']])
  })
  it('super: o alvo é o institutionId do corpo; sem ele com `active` → 400; sem `active` nem senha, nada é escrito', async () => {
    expect((await editUser(SUPER, 40, { active: 'S' }).catch(e => e)).fields[0].field).toBe('institutionId')
    await editUser(SUPER, 40, {})
    expect(withAccessWrite).not.toHaveBeenCalled()
  })
  it('ativar/inativar onde não há vínculo → 400 (vincule antes)', async () => {
    expect((await editUser(SUPER, 40, { active: 'S', institutionId: 9 }).catch(e => e)).statusCode).toBe(400)
    nothingWritten()
  })
  it('admin NÃO edita usuário de outra institution (404 — sem vazar existência)', async () => {
    m(invite.listUserLinks).mockResolvedValue([link({ institutionId: 9 })])
    expect((await editUser(ADMIN, 40, { active: 'N' }).catch(e => e)).statusCode).toBe(404)
    nothingWritten()
  })
  it('D-PV12: a conta com vínculo SUPER (vivo ou adormecido) só o Super altera; vínculo com OUTRO estabelecimento não barra (A-PV13)', async () => {
    m(invite.listUserLinks).mockResolvedValue([link({}), link({ institutionId: 1, kind: 'super', alive: false })])
    expect((await editUser(ADMIN, 40, { active: 'N' }).catch(e => e)).code).toBe('USER_MANAGED_BY_SUPER')
    m(invite.listUserLinks).mockResolvedValue([link({}), link({ institutionId: 9, kind: 'admin' })])
    await editUser(ADMIN, 40, { active: 'N' })
    expect(linkRepo.setLinkActive).toHaveBeenCalledTimes(1)
  })
  it('A-UC8: o admin cujo vínculo é convite nunca aceito (pendente ou retirado) → 409 INVITE_PENDING; nem o Super ativa o pendente/retirado', async () => {
    for (const state of ['pending', 'withdrawn'] as const) {
      m(invite.listUserLinks).mockResolvedValue([link({ invite: state, alive: false })])
      expect([state, (await editUser(ADMIN, 40, { active: 'N' }).catch(e => e)).code]).toEqual([state, 'INVITE_PENDING'])
      expect([state, (await editUser(SUPER, 40, { active: 'S', institutionId: 7 }).catch(e => e)).code]).toEqual([state, 'INVITE_PENDING'])
    }
    nothingWritten()
    m(invite.listUserLinks).mockResolvedValue([link({ alive: false })])
    await editUser(SUPER, 40, { active: 'S', institutionId: 7 })   // reativar um já aceito segue direto
    expect(m(linkRepo.setLinkActive).mock.calls).toEqual([[conn, 40, 7, 'S']])
  })
  it('D-PV48: credencial que já existe → 409 PASSWORD_OWNER_ONLY, nada gravado', async () => {
    m(repo.hasCredentialRow).mockResolvedValue(true)
    expect((await editUser(ADMIN, 40, { password: 'frase longa e boa 9', email: 'ana@acme.com.br' }).catch(e => e)).code).toBe('PASSWORD_OWNER_ONLY')
    nothingWritten()
  })
  it('A-PV23: o ator SEM credencial recebe a 1ª senha com o e-mail de LOGIN do cadastro; e-mail diferente → 409 LOGIN_EMAIL_IMMUTABLE', async () => {
    m(repo.getUser).mockResolvedValue({ id: 40, email: null, hasCredential: false })
    m(repo.loginMailingEmail).mockResolvedValue('Ana@Acme.com.br')
    expect((await editUser(ADMIN, 40, { password: 'frase longa e boa 9', email: 'b@acme.com.br' }).catch(e => e)).code).toBe('LOGIN_EMAIL_IMMUTABLE')
    nothingWritten()
    await editUser(ADMIN, 40, { password: 'frase longa e boa 9', email: 'ANA@acme.com.br', active: 'S' })
    expect(m(cred.insertAdminCredential).mock.calls).toEqual([[conn, 40, 'ANA@acme.com.br', 'HASH(frase longa e boa 9)']])
    expect(m(linkRepo.setLinkActive).mock.calls).toEqual([[conn, 40, 7, 'S']])
    expect(withAccessWrite).toHaveBeenCalledTimes(1)
  })
  it('a exclusão de usuário não existe (D-UC1): nenhum DELETE e nenhuma escrita em tb_user', () => {
    const src = ['users/users.service.ts', 'users/users.routes.ts', 'link/link.repository.ts', 'credential/credential.repository.ts']
      .map(f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n')
    expect(src).not.toMatch(/\bDELETE\s+FROM\b|router\.delete|\.tb_user\s+SET|INTO\s+\$\{[^}]+\}\.tb_user\b/)
  })
})

describe('lista, detalhe, critérios e lookup (escopo)', () => {
  it('super sem institutionId lista todos; com institutionId filtra; o admin é sempre limitado à própria institution', async () => {
    const q = { filter: '', page: 1, pageSize: 20, offset: 0, criteria: { sql: '', params: [] } } as any
    await fetchUsers(SUPER, q, null); await fetchUsers(SUPER, q, 9); await fetchUsers(ADMIN, q, 9)
    expect(m(repo.listUsers).mock.calls.map(c => c[1])).toEqual([null, 9, 7])
  })
  it('fetchUser: o ativo é o do vínculo em foco (admin forçado ao JWT); de outra institution → 404', async () => {
    m(invite.listUserLinks).mockResolvedValue([link({})])
    m(repo.getUser).mockResolvedValue({ id: 40 })
    await fetchUser(ADMIN, 40, 9)
    expect(m(repo.getUser).mock.calls[0]).toEqual([40, 7])
    m(invite.listUserLinks).mockResolvedValue([link({ institutionId: 9 })])
    expect((await fetchUser(ADMIN, 40).catch(e => e)).statusCode).toBe(404)
  })
  it('D-BA24: "instituição" só para o Super; `kind` só com vínculo em foco; o lookup do admin → 403', async () => {
    expect(userSearchCriteriaFor(ADMIN, null).map(c => c.key)).toEqual(['name', 'email', 'kind', 'active', 'createdAt'])
    expect(userSearchCriteriaFor(SUPER, null).map(c => c.key)).toEqual(['name', 'email', 'institution', 'active', 'createdAt'])
    expect((await fetchInstitutionLookup(ADMIN, 'x').catch(e => e)).statusCode).toBe(403)
  })
  it('A-UC4: o critério "nome" e a data escondem o valor no foco do convite nunca aceito; o e-mail é o da CREDENCIAL', () => {
    const c = Object.fromEntries(userSearchCriteriaFor(SUPER, 7).map(x => [x.key, x.expr]))
    for (const e of [...(c.name as string[]), c.createdAt as string]) expect(e).toMatch(/^CASE WHEN \(ihu\.invited_at IS NOT NULL AND ihu\.accepted_at IS NULL\) THEN NULL/)
    expect(c.email).toBe('cr.login_email')
  })
})

describe('vínculos (D-UC16) e retirada do convite (D-UC15)', () => {
  it('o Super sincroniza com kind e é o convidante; um aviso por estabelecimento com convite novo; o admin → 403', async () => {
    m(linkRepo.setInstitutionLinks).mockResolvedValue([7, 9])
    await saveInstitutionLinks(SUPER, 40, [{ institutionId: 7, kind: 'admin' }, { institutionId: 9, kind: 'user' }])
    expect(m(linkRepo.setInstitutionLinks).mock.calls[0]).toEqual([conn, 40, [{ institutionId: 7, kind: 'admin' }, { institutionId: 9, kind: 'user' }], 1])
    expect(m(notice.notifyInvite).mock.calls).toEqual([[40, 7], [40, 9]])
    expect((await saveInstitutionLinks(ADMIN, 40, []).catch(e => e)).statusCode).toBe(403)
    expect((await fetchInstitutionLinks(ADMIN, 40).catch(e => e)).statusCode).toBe(403)
  })
  it('o admin retira no PRÓPRIO estabelecimento; o Super informa (sem ele, 400); sem convite pendente o 409 passa adiante', async () => {
    await withdrawUserInvite(ADMIN, 40, 99)
    expect(m(linkRepo.withdrawInvite).mock.calls).toEqual([[conn, 40, 7]])
    expect((await withdrawUserInvite(SUPER, 40, null).catch(e => e)).fields[0].field).toBe('institutionId')
    m(linkRepo.withdrawInvite).mockRejectedValueOnce(new HttpError(409, 'não', [], 'INVITE_NOT_PENDING'))
    expect((await withdrawUserInvite(SUPER, 40, 9).catch(e => e)).code).toBe('INVITE_NOT_PENDING')
  })
})

describe('o escritor do vínculo — o par (institution, usuário) e o estado do convite (conv-e2-p6-group-barrier)', () => {
  const fake = (rows: unknown[]) => {
    const calls: [string, unknown[]][] = []
    return { calls, conn: { query: jest.fn(async (sql: string, params: unknown[] = []) => {
      calls.push([sql.replace(/\s+/g, ' ').trim(), params])
      return /^\s*SELECT/.test(sql) ? [rows, []] : [{ affectedRows: 1 }, []]
    }) } }
  }
  const real = jest.requireActual('../link/link.repository') as typeof linkRepo
  it('o convite da FILIAL lê e grava só o par (filial, usuário), com a linha TRAVADA', async () => {
    const f = fake([])
    expect(await real.inviteToInstitution(f.conn as any, 55, 8, 'user', 30)).toBe('invited')
    expect(f.calls[0][0]).toMatch(/WHERE tb_institution_id = \? AND tb_user_id = \? FOR UPDATE$/)
    expect(f.calls[0][1]).toEqual([8, 55])
    expect(f.calls[1][0]).toMatch(/^INSERT INTO `[a-z_]+`\.tb_institution_has_user .* VALUES \(\?, \?, \?, 'N', NOW\(\), NOW\(\), 'N', \?, NOW\(\)\)$/)
    expect(f.calls[1][1]).toEqual([8, 55, 'user', 30])
  })
  it('pendente → nada muda (só o perfil, se outro); retirado ou excluído nunca aceito → renovado; aceito → 409 USER_ALREADY_LINKED', async () => {
    expect(await real.inviteToInstitution(fake([{ deleted: 'N', inviteState: 'pending' }]).conn as any, 55, 8, 'user', 30)).toBe('already-pending')
    expect(await real.inviteToInstitution(fake([{ deleted: 'N', inviteState: 'withdrawn' }]).conn as any, 55, 8, 'user', 30)).toBe('reinvited')
    expect(await real.inviteToInstitution(fake([{ deleted: 'S', inviteState: null }]).conn as any, 55, 8, 'user', 30)).toBe('reinvited')
    for (const r of [{ deleted: 'N', inviteState: 'accepted' }, { deleted: 'N', inviteState: null }, { deleted: 'S', inviteState: 'accepted' }]) {
      expect((await real.inviteToInstitution(fake([r]).conn as any, 55, 8, 'user', 30).catch(e => e)).code).toBe('USER_ALREADY_LINKED')
    }
  })
  it('a retirada só toca o par e só o convite PENDENTE; 0 linha → 409 INVITE_NOT_PENDING', async () => {
    const f = fake([])
    await real.withdrawInvite(f.conn as any, 55, 8)
    expect(f.calls[0][0]).toMatch(/WHERE tb_institution_id = \? AND tb_user_id = \? AND deleted = 'N' AND \(invited_at IS NOT NULL AND accepted_at IS NULL AND invite_withdrawn_at IS NULL\)$/)
    expect(f.calls[0][1]).toEqual([8, 55])
    const z = { query: jest.fn(async () => [{ affectedRows: 0 }, []]) }
    expect((await real.withdrawInvite(z as any, 55, 8).catch(e => e)).code).toBe('INVITE_NOT_PENDING')
  })
  it('o vínculo da criação nasce ativo e aceito no MESMO instante (D-UC14)', async () => {
    const f = fake([])
    await real.insertAcceptedLink(f.conn as any, 80, 7, 'admin', 1)
    expect(f.calls[0][0]).toMatch(/VALUES \(\?, \?, \?, 'S', NOW\(\), NOW\(\), 'N', \?, NOW\(\), NOW\(\)\)$/)
  })
})

describe('o aviso do convite (conv-e2-p2-invite-notice)', () => {
  const real = jest.requireActual('../link/invite-notice') as typeof notice
  it('o texto não leva token, link nem endereço; o nome do estabelecimento sai escapado no HTML', () => {
    const { text, html } = real.inviteNoticeText('<Acme & Cia>')
    expect(html).toContain('&lt;Acme &amp; Cia&gt;')
    expect(text + html).not.toMatch(/https?:|token|@/i)
  })
  it('sem dados (sem credencial viva) só avisa no log; o carregador recebe o par', async () => {
    const load = jest.fn(async () => null)
    real.notifyInvite(55, 7, load)
    await real.waitForPendingInviteNotices()
    expect(load).toHaveBeenCalledWith(55, 7)
  })
})

describe('as rotas (POST/PUT com o contrato fechado, adminGuard)', () => {
  const SESSIONS: Record<string, object> = {
    ADMIN: { institutionId: 7, userId: 30, schemaName: 'setes_acme', profile: 'admin', vendor: false },
    USER: { institutionId: 7, userId: 31, schemaName: 'setes_acme', profile: 'user', vendor: false },
    SUPER: { institutionId: 1, userId: 1, schemaName: 'setes_setes', profile: 'super', vendor: true },
  }
  const app = express()
  app.use(express.json())
  app.use((req: Request, _res: Response, next: NextFunction) => { const s = SESSIONS[String(req.headers.authorization)]; if (s) req.institution = s as any; next() })
  app.use('/v1/users', adminGuard, usersRoutes)

  it('usuário comum → 403 em toda rota (D-PV5: a tela é do perfil admin)', async () => {
    expect((await request(app).get('/v1/users').set('Authorization', 'USER')).status).toBe(403)
    expect((await request(app).post('/v1/users').set('Authorization', 'USER').send({ email: 'a@b.com' })).status).toBe(403)
  })
  it('POST sem userId = 1ª chamada (200 invited); com userId = 2ª (201 admitted); campo fora do contrato → 400', async () => {
    m(repo.findLoginEmailOwner).mockResolvedValue(55)
    const a = await request(app).post('/v1/users').set('Authorization', 'ADMIN').send({ email: 'ana@acme.com.br' })
    expect([a.status, a.body.data]).toEqual([200, { outcome: 'invited', userId: 55, invite: 'pending' }])
    const b = await request(app).post('/v1/users').set('Authorization', 'ADMIN')
      .send({ userId: 80, email: 'ana@acme.com.br', password: 'frase longa e boa 9' })
    expect([b.status, b.body.data]).toEqual([201, { outcome: 'admitted', userId: 80 }])
    for (const body of [{ email: 'x@acme.com.br', nameCompany: 'X' }, { email: 'x@acme.com.br', password: 'frase longa e boa 9' },
      { userId: 80, email: 'x@acme.com.br' }, { userId: 80, email: 'x@acme.com.br', password: '        ' }]) {
      expect([body, (await request(app).post('/v1/users').set('Authorization', 'ADMIN').send(body)).status]).toEqual([body, 400])
    }
  })
  it('PUT com e-mail diferente e senha → 409 no campo; id inválido → 400; DELETE não existe', async () => {
    m(repo.getUser).mockResolvedValue({ id: 40, email: null, hasCredential: false })
    m(invite.listUserLinks).mockResolvedValue([link({})])
    const r = await request(app).put('/v1/users/40').set('Authorization', 'ADMIN').send({ password: 'frase longa e boa 9', email: 'b@acme.com.br' })
    expect([r.status, r.body.code]).toEqual([409, 'LOGIN_EMAIL_IMMUTABLE'])
    expect((await request(app).put('/v1/users/abc').set('Authorization', 'ADMIN').send({})).status).toBe(400)
    expect((await request(app).delete('/v1/users/40').set('Authorization', 'ADMIN')).status).toBe(404)
    nothingWritten()
  })
})
