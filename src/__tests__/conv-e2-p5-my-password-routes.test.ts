/// <reference types="jest" />
// Origem: `setes-api/src/__tests__/conv-e2-p5-my-password-routes.test.ts`.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (AUTH.E2.P7.T4).
// Adaptação (auth-api): rotas sob /v1 (`createApp`); o token FINAL não leva `role` (D-AU3); a sessão viva (`../access/session`) é dublada
// aqui (a auth-api não tem o mock global do setes-api — src/test-setup/access-session.mock.ts).
// CONV.E2.P5 — as rotas da "minha senha" (D-UC7, D-UC8, D-UC18): o titular vem SEMPRE do token (nunca do corpo), os campos obrigatórios
// e as recusas da rota LOGADA (nunca 401 — o app leria "a sessão caiu"). Serviço dublado.
import request from 'supertest'
import { testToken } from '../test-setup/test-token'
import * as service from '../login/auth.service'
import { HttpError } from '../http/errors'

jest.mock('../login/auth.service', () => ({
  ...jest.requireActual('../login/auth.service'),
  requestMyPasswordCode: jest.fn(), changeMyPassword: jest.fn(),
}))
jest.mock('../access/session', () => ({
  ...jest.requireActual('../access/session'),
  liveSession: jest.fn(async (identity: any) => ({ ...identity, profile: 'user', vendor: false })),
}))

import pool from '../db/connection'
import { createApp } from '../app'

const app = createApp({ pool })
const mockRequest = service.requestMyPasswordCode as jest.Mock
const mockChange  = service.changeMyPassword as jest.Mock
const token = () => testToken({ userId: 42, institutionId: 7, schemaName: 'setes_alpha' })

beforeEach(() => { jest.clearAllMocks(); mockRequest.mockResolvedValue(undefined); mockChange.mockResolvedValue(undefined) })

describe('POST /v1/my-password/code', () => {
  it('o titular vem do TOKEN — um userId/e-mail no corpo é ignorado', async () => {
    const r = await request(app).post('/v1/my-password/code').set('Authorization', `Bearer ${token()}`)
      .send({ currentPassword: 'Atual#2026#x', userId: 1, email: 'outro@x.com' })
    expect(r.status).toBe(202)
    expect(mockRequest).toHaveBeenCalledWith(42, 'Atual#2026#x')
  })
  it('sem token = 401; sem a senha atual = 400 (nada chamado)', async () => {
    expect((await request(app).post('/v1/my-password/code').send({ currentPassword: 'x' })).status).toBe(401)
    expect((await request(app).post('/v1/my-password/code').set('Authorization', `Bearer ${token()}`).send({})).status).toBe(400)
    expect(mockRequest).not.toHaveBeenCalled()
  })
  it('a recusa sai com o code e os fields do serviço (422 MY_PASSWORD_REFUSED)', async () => {
    mockRequest.mockRejectedValue(new HttpError(422, 'Senha atual incorreta', [{ field: 'currentPassword', message: 'x' }], 'MY_PASSWORD_REFUSED'))
    const r = await request(app).post('/v1/my-password/code').set('Authorization', `Bearer ${token()}`).send({ currentPassword: 'x' })
    expect(r.status).toBe(422)
    expect(r.body).toMatchObject({ code: 'MY_PASSWORD_REFUSED', fields: [{ field: 'currentPassword' }] })
  })
})

describe('POST /v1/my-password', () => {
  it('o titular vem do TOKEN; a resposta pede para entrar de novo (reauth)', async () => {
    const r = await request(app).post('/v1/my-password').set('Authorization', `Bearer ${token()}`)
      .send({ code: '123456', newPassword: 'Nova#Senha#2026', userId: 1 })
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ ok: true, reauth: true })
    expect(mockChange).toHaveBeenCalledWith(42, '123456', 'Nova#Senha#2026')
  })
  it('campos ausentes ou senha que não é texto = 400 (nada chamado)', async () => {
    for (const body of [{}, { code: '1' }, { newPassword: 'x' }, { code: '1', newPassword: {} }]) {
      expect((await request(app).post('/v1/my-password').set('Authorization', `Bearer ${token()}`).send(body)).status).toBe(400)
    }
    expect(mockChange).not.toHaveBeenCalled()
  })
})

describe('serviço — a recusa da rota logada nunca é 401', () => {
  it('requestMyPasswordCode sem conta ativa = 422 MY_PASSWORD_REFUSED', async () => {
    const real = jest.requireActual('../login/auth.service') as typeof service
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const repo = require('../login/auth.repository')
    const spy = jest.spyOn(repo, 'findAuthUserById').mockResolvedValue(null)
    await expect(real.requestMyPasswordCode(42, 'x')).rejects.toMatchObject({ statusCode: 422, code: 'MY_PASSWORD_REFUSED' })
    await expect(real.changeMyPassword(42, '123456', 'Nova#Senha#2026')).rejects.toMatchObject({ statusCode: 422, code: 'MY_PASSWORD_CODE_INVALID' })
    spy.mockRestore()
  })
})
