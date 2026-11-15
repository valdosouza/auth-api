/// <reference types="jest" />
// Origem: `setes-api/src/__tests__/auth.middleware.test.ts`.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (AUTH.E2.P7.T4).
// Adaptação (auth-api): o token final só leva a identidade (D-AU3 — um `role` presente é tolerado e IGNORADO, D-AU19); a rota logada
// exercida é `POST /v1/switch-institution` (corpo `{}` = 400 DEPOIS do middleware, sem banco) e o health é `/v1/health`; a sessão viva
// (`../access/session`) é dublada (a auth-api não tem o mock global do setes-api); sem `JWT_SECRET` (nunca existiu na auth-api).
import request from 'supertest'
import jwt     from 'jsonwebtoken'

jest.mock('../db/connection', () => ({
  __esModule: true, default: { query: jest.fn(), getConnection: jest.fn(), end: jest.fn() },
}))
jest.mock('../access/session', () => ({
  ...jest.requireActual('../access/session'),
  liveSession: jest.fn(async (who: any) => ({ ...who, profile: 'user', vendor: false })),
}))

import { createApp } from '../app'
import { testToken } from '../test-setup/test-token'
import { SELECTION_SCOPE } from '../token/product-token'

// D-F13: o token do produto é RS256 com `kid`.
const FINAL = { institutionId: 2, userId: 2, schemaName: 'setes_alpha' }
const app = createApp({ pool: { query: jest.fn().mockResolvedValue([[]]) } as any })

async function call(token?: string) {
  const r = request(app).post('/v1/switch-institution')
  return (token === undefined ? r : r.set('Authorization', `Bearer ${token}`)).send({})
}

describe('auth.middleware', () => {
  it('retorna 200 em /health sem token', async () => {
    const res = await request(app).get('/v1/health')
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('ok')
  })

  it('retorna 401 sem Authorization header', async () => {
    expect((await call()).status).toBe(401)
  })

  it('retorna 401 com token malformado', async () => {
    expect((await call('token.invalido.aqui')).status).toBe(401)
  })

  it('passa com token RS256 válido (não testa banco, apenas o middleware)', async () => {
    // a rota responde 400 (institutionId ausente) — não 401: o middleware passou
    expect((await call(testToken(FINAL))).status).not.toBe(401)
  })

  describe('D-F13 — recusas', () => {
    it('HS256 (o modelo aposentado) → 401, com qualquer segredo', async () => {
      for (const secret of ['sua_chave_secreta_aqui', 'segredo-hs256-aposentado']) {
        expect((await call(jwt.sign(FINAL, secret, { keyid: process.env.AUTH_JWT_KID }))).status).toBe(401)
      }
    })
    it('assinado por OUTRA chave RSA com o kid de teste → 401 (assinatura não confere)', async () => {
      expect((await call(testToken(FINAL, { keyPath: process.env.TEST_JWT_OTHER_KEY_PATH }))).status).toBe(401)
    })
    it('sem kid ou com kid desconhecido → 401', async () => {
      expect((await call(testToken(FINAL, { kid: null }))).status).toBe(401)
      expect((await call(testToken(FINAL, { kid: 'outro' }))).status).toBe(401)
    })
    it('expirado → 401 "Token expirado"', async () => {
      const res = await call(testToken(FINAL, { expiresIn: -10 }))
      expect(res.status).toBe(401)
      expect(res.body.error).toBe('Token expirado')
    })
    it('alg none → 401', async () => {
      const none = jwt.sign(FINAL, '', { algorithm: 'none' as any, keyid: process.env.AUTH_JWT_KID })
      expect((await call(none)).status).toBe(401)
    })
    it('o token de SELEÇÃO não autentica rota (marca própria — scope)', async () => {
      expect((await call(testToken({ userId: 2, scope: SELECTION_SCOPE }, { expiresIn: '5m' }))).status).toBe(401)
      // nem com a identidade completa junto: `scope` presente = não é token final
      expect((await call(testToken({ ...FINAL, scope: SELECTION_SCOPE }))).status).toBe(401)
    })
    it('forma incompleta ou schema fora do padrão → 401', async () => {
      // (o caso `role: ''` do setes-api saiu: na auth-api o `role` não é lido — D-AU3/D-AU19; o `{ userId, role }` sem identidade fica)
      for (const p of [
        { ...FINAL, institutionId: 0 }, { ...FINAL, institutionId: '2' },
        { ...FINAL, schemaName: 'outro_schema' }, { ...FINAL, schemaName: 'setes_x`; DROP' }, { userId: 2, role: 'user' },
      ]) {
        expect((await call(testToken(p))).status).toBe(401)
      }
    })
  })
})
