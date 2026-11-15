/// <reference types="jest" />
// Origem: `setes-api/src/__tests__/auth-login.test.ts`.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (AUTH.E2.P7.T4).
// Adaptação (auth-api): o token FINAL não leva `role` (D-AU3) — o perfil vem no `context` da resposta (`{ profile }`, da linha da
// `vw_user_link`; null/desconhecido = 'user'); sem `session-context`/`isSalesman` (fica no setes-api); o banco central é `` `setes_central` ``
// (backtick — `AUTH_CENTRAL_DB`); a seleção confere a sessão viva (`../access/session`, dublada aqui — a auth-api não tem o mock global).
import fs from 'fs'
import { createPrivateKey, createPublicKey } from 'crypto'
import jwt from 'jsonwebtoken'
import { testToken } from '../test-setup/test-token'
import * as authRepo from '../login/auth.repository'
import { login, selectInstitution, switchInstitution, setLoginRefusalFloor, LOGIN_REFUSAL_FLOOR_MS } from '../login/auth.service'
import pool from '../db/connection'

jest.mock('../login/auth.repository', () => ({
  ...jest.requireActual('../login/auth.repository'),
  // CONV.E2.P3 (D-UC12): o aceite do convite no login — aqui nenhum convite pendente (provado em `conv-e2-p3-login-accept.test.ts`)
  acceptPendingInvites: jest.fn().mockResolvedValue([]),
  hasPendingInvites: jest.fn().mockResolvedValue(false),   // CONV.E2.P7 (D-UC19): sem convite esperando aqui
  findUserByEmail: jest.fn(), getInstitutionsForUser: jest.fn(),
  // Ondas 1+2 do endurecer (D-EA1/D-EA2): o login passa pelo pré-filtro e pela trava da credencial — aqui sem falhas na janela
  // (o limite por conta é provado em `auth-login-lock-d-ea1.test.ts`)
  countLoginFailuresInWindow: jest.fn(), lockUserCredential: jest.fn(), insertLoginFailure: jest.fn(),
  // Onda 4 (D-EA9): a senha certa em MD5 legado é regravada em scrypt no login admitido (compare-and-set)
  rehashPassword: jest.fn().mockResolvedValue(true),
}))
jest.mock('../db/connection', () => ({
  __esModule: true, default: { query: jest.fn(), getConnection: jest.fn(), end: jest.fn() },
}))
// a seleção confere a SESSÃO VIVA com o iat do token de seleção (D-EA7) — aqui sempre viva
jest.mock('../access/session', () => ({
  ...jest.requireActual('../access/session'),
  liveSession: jest.fn(async (who: any) => ({ ...who, profile: 'user', vendor: false })),
}))

const mockFindUser         = authRepo.findUserByEmail        as jest.Mock
const mockGetInstitutions  = authRepo.getInstitutionsForUser as jest.Mock
const mockCountFailures    = authRepo.countLoginFailuresInWindow as jest.Mock
const mockLock             = authRepo.lockUserCredential     as jest.Mock
const fakeConn = { beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn(), query: jest.fn() }
beforeAll(() => setLoginRefusalFloor(0))
afterAll(() => setLoginRefusalFloor(LOGIN_REFUSAL_FLOOR_MS))

// D-F13: os tokens saem em RS256 com o kid de assinatura da auth-api — conferidos com a chave PÚBLICA de teste
const PUBLIC = createPublicKey(createPrivateKey(fs.readFileSync(process.env.AUTH_JWT_PRIVATE_KEY_PATH!, 'utf8')))
function verifyRs256(token: string): any {
  const { header } = jwt.decode(token, { complete: true }) as any
  expect(header).toMatchObject({ alg: 'RS256', kid: process.env.AUTH_JWT_KID })
  return jwt.verify(token, PUBLIC, { algorithms: ['RS256'] })
}

// md5('12345') — mesmo hash do seed
const MD5_12345 = '827CCB0EEA8A706C4C34A16891F84E7B'

const setesLink = { institutionId: 1, schemaName: 'setes_setes', name: 'GESTAO COMPUTACIONAL SETES', profile: 'super' }
const alphaLink = { institutionId: 2, schemaName: 'setes_alpha', name: 'Empresa Alpha', profile: 'admin' }

describe('auth.service — login', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockFindUser.mockResolvedValue({ id: 1, password: MD5_12345, active: 'S' })
    mockCountFailures.mockResolvedValue(0)
    mockLock.mockResolvedValue({ id: 1, password: MD5_12345, active: 'S' })
    ;(pool.getConnection as jest.Mock).mockResolvedValue(fakeConn)
  })

  it('senha errada retorna 401', async () => {
    await expect(login('valdo@setes.com.br', 'errada')).rejects.toMatchObject({ statusCode: 401 })
  })

  it('email inexistente retorna 401', async () => {
    mockFindUser.mockResolvedValue(null)
    await expect(login('nao@existe.com', '12345')).rejects.toMatchObject({ statusCode: 401 })
  })

  it('usuário sem institution ativa retorna a MESMA 401 da senha errada (D-EA6 — o 403 morreu)', async () => {
    mockGetInstitutions.mockResolvedValue([])
    await expect(login('valdo@setes.com.br', '12345')).rejects.toMatchObject({ statusCode: 401, message: 'Email ou senha inválidos' })
  })

  it('1 institution: emite JWT final direto com institutionId/schemaName', async () => {
    mockGetInstitutions.mockResolvedValue([setesLink])
    const result = await login('valdo@setes.com.br', '12345')

    expect(result.status).toBe('ok')
    const payload = verifyRs256(result.token)
    expect(payload.institutionId).toBe(1)
    expect(payload.userId).toBe(1)
    // D-AU3: o token não leva `role` — o perfil vai no `context` da resposta
    expect(payload.role).toBeUndefined()
    expect(payload.schemaName).toBe('setes_setes')
    // decisão 17: bloco context acompanha o token final — e NÃO entra no JWT
    expect(result.context).toEqual({ profile: 'super' })
    expect(payload.profile).toBeUndefined()
  })

  it('N institutions: retorna lista + token de seleção (sem institutionId)', async () => {
    mockGetInstitutions.mockResolvedValue([setesLink, alphaLink])
    const result = await login('valdo@setes.com.br', '12345')

    expect(result.status).toBe('select')
    expect(result.institutions).toHaveLength(2)
    const payload = verifyRs256(result.token)
    expect(payload.scope).toBe('select-institution')
    expect(payload.institutionId).toBeUndefined()   // não passa no auth.middleware
  })

  // Costura A1 da auth-api (D-AU3/D-AU6): o rebaixamento da decisão 14 é da VIEW `setes_central.vw_user_link` (o ÚNICO intérprete de
  // `tb_institution_has_user.kind`). O login não reinterpreta nada: o repositório lê o `profile` da view e o service o repassa ao `context`.
  it("'super' fora da institution 1 é rebaixado para 'user' (decisão 14) — pela VIEW; o login repassa o perfil da linha", async () => {
    // (1) o repositório REAL lê o vínculo e o perfil da view (nunca `tb_institution_has_user.kind` cru)
    const realRepo = jest.requireActual('../login/auth.repository') as typeof authRepo
    // o pool está dublado neste arquivo: o repositório REAL lê pelo pool dublado
    const spy = jest.spyOn(pool as any, 'query').mockResolvedValueOnce([
      [{ institutionId: 2, schemaName: 'setes_alpha', name: 'Empresa Alpha', profile: 'user' }], [],
    ] as any)
    try {
      const links = await realRepo.getInstitutionsForUser(1)
      const [sql, params] = spy.mock.calls[0] as [string, any[]]
      const flat = sql.replace(/\s+/g, ' ')
      expect(flat).toMatch(/FROM `setes_central`\.vw_user_link l/)
      expect(flat).toMatch(/\bl\.profile\b/)
      expect(flat).not.toMatch(/tb_institution_has_user/)
      expect(params).toEqual([1])
      expect(links).toEqual([{ institutionId: 2, schemaName: 'setes_alpha', name: 'Empresa Alpha', profile: 'user' }])
    } finally {
      spy.mockRestore()
    }

    // (2) a linha que a view devolve para o vínculo 'super' com a institution 2 (perfil já rebaixado) → context 'user', token sem role
    mockGetInstitutions.mockResolvedValue([{ ...alphaLink, profile: 'user' }])
    const result = await login('valdo@setes.com.br', '12345')
    const payload = verifyRs256(result.token)
    expect(payload.institutionId).toBe(2)
    expect(payload.role).toBeUndefined()
    expect(result.context).toEqual({ profile: 'user' })

    // (3) o service não tem regra própria de perfil: repassa o que a linha traz (a regra mora UMA vez, na view)
    mockGetInstitutions.mockResolvedValue([{ ...alphaLink, profile: 'admin' }])
    expect((await login('valdo@setes.com.br', '12345')).context).toEqual({ profile: 'admin' })
    mockGetInstitutions.mockResolvedValue([{ ...alphaLink, profile: null }])
    expect((await login('valdo@setes.com.br', '12345')).context).toEqual({ profile: 'user' })
  })
})

describe('auth.service — select/switch institution', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockGetInstitutions.mockResolvedValue([setesLink, alphaLink])
  })

  function makeSelectionToken(userId = 1) {
    return testToken({ userId, scope: 'select-institution' }, { expiresIn: '5m' })
  }

  it('seleção com vínculo válido emite JWT final (+ context — decisão 17)', async () => {
    const issued = await selectInstitution(makeSelectionToken(), 2)
    const payload = verifyRs256(issued.token)
    expect(payload.institutionId).toBe(2)
    expect(payload.schemaName).toBe('setes_alpha')
    expect(payload.role).toBeUndefined()
    expect(issued.context).toEqual({ profile: 'admin' })
  })

  it('seleção de institution sem vínculo retorna 403', async () => {
    await expect(selectInstitution(makeSelectionToken(), 99)).rejects.toMatchObject({ statusCode: 403 })
  })

  it('token de seleção inválido retorna 401', async () => {
    await expect(selectInstitution('token.invalido.aqui', 2)).rejects.toMatchObject({ statusCode: 401 })
  })

  it('JWT final não serve como token de seleção (scope errado)', async () => {
    const finalToken = testToken({ institutionId: 1, userId: 1, schemaName: 'setes_setes' })
    await expect(selectInstitution(finalToken, 2)).rejects.toMatchObject({ statusCode: 401 })
  })

  it('D-F13: seleção em HS256, de outra chave, sem kid ou carregando institutionId → 401', async () => {
    for (const t of [
      jwt.sign({ userId: 1, scope: 'select-institution' }, 'qualquer-segredo', { expiresIn: '5m', keyid: process.env.AUTH_JWT_KID }),
      testToken({ userId: 1, scope: 'select-institution' }, { keyPath: process.env.TEST_JWT_OTHER_KEY_PATH }),
      testToken({ userId: 1, scope: 'select-institution' }, { kid: null }),
      testToken({ userId: 1, scope: 'select-institution', institutionId: 2 }),
      testToken({ userId: 0, scope: 'select-institution' }),
      testToken({ userId: 1, scope: 'select-institution' }, { expiresIn: -5 }),
    ]) {
      await expect(selectInstitution(t, 2)).rejects.toMatchObject({ statusCode: 401 })
    }
  })

  it('switch-institution revalida o vínculo no banco', async () => {
    const now = Math.floor(Date.now() / 1000)
    const times = { iat: now - 600, exp: now - 600 + 24 * 3600 }
    const issued = await switchInstitution(1, 2, times)
    const payload = verifyRs256(issued.token)
    expect(payload.institutionId).toBe(2)
    // re-gate adversarial do P3: o token renovado HERDA o iat/exp do apresentado — renovar não lava a sessão (decisão 19: sem refresh)
    expect([payload.iat, payload.exp]).toEqual([times.iat, times.exp])

    await expect(switchInstitution(1, 99, times)).rejects.toMatchObject({ statusCode: 403 })
  })
})
