/// <reference types="jest" />
// Origem: `setes-api/src/__tests__/product-token.test.ts`.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (AUTH.E2.P7.T4).
// D-F13: o JWT do produto é RS256 com `kid`. Configuração que falha ALTO, rotação por `kid`, marca própria dos dois tokens.
// Adaptação (auth-api): as variáveis são `AUTH_JWT_PRIVATE_KEY_PATH` / `AUTH_JWT_KID` / `AUTH_JWT_PUBLIC_KEYS` (D-AU16 — `kid` obrigatório,
// o `'default'` do setes-api recusado); o token final só leva a identidade (D-AU3 — sem `role`); o verificador é `verifyFinalTokenWithIat`
// (devolve `{ identity, iat }`); o reset do anel é `setJwtKeyRing(null)`.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { generateKeyPairSync, createPrivateKey, createPublicKey } from 'crypto'
import jwt from 'jsonwebtoken'
import {
  loadJwtKeyRing, setJwtKeyRing, assertJwtKeys, signFinalToken, signSelectionToken, verifyFinalTokenWithIat, verifySelectionToken,
  SELECTION_SCOPE,
} from '../token/product-token'
import { testToken } from '../test-setup/test-token'

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'product-token-'))
function pem(name: string, kind: 'rsa2048' | 'rsa1024' | 'ec', which: 'private' | 'public' = 'private'): string {
  const pair = kind === 'ec' ? generateKeyPairSync('ec', { namedCurve: 'P-256' })
    : generateKeyPairSync('rsa', { modulusLength: kind === 'rsa1024' ? 1024 : 2048 })
  const file = path.join(DIR, `${name}.${which}.pem`)
  fs.writeFileSync(file, which === 'private' ? pair.privateKey.export({ type: 'pkcs8', format: 'pem' }) : pair.publicKey.export({ type: 'spki', format: 'pem' }))
  return file
}
const ENV0 = { ...process.env }
const FINAL = { institutionId: 1, userId: 1, schemaName: 'setes_setes' }
const verifyFinalToken = (t: string) => verifyFinalTokenWithIat(t).identity

afterEach(() => { process.env = { ...ENV0 }; setJwtKeyRing(null) })
afterAll(() => fs.rmSync(DIR, { recursive: true, force: true }))

describe('configuração — falha ALTO, nunca cai para HS256', () => {
  it('sem AUTH_JWT_PRIVATE_KEY_PATH → erro que manda configurar; o boot não sobe', () => {
    expect(() => loadJwtKeyRing({ JWT_SECRET: 'x' })).toThrow(/Configure AUTH_JWT_PRIVATE_KEY_PATH/)
    delete process.env.AUTH_JWT_PRIVATE_KEY_PATH
    setJwtKeyRing(null)
    expect(() => assertJwtKeys()).toThrow(/AUTH_JWT_PRIVATE_KEY_PATH/)
  })
  it('arquivo ausente, PEM público no lugar do privado, chave EC ou RSA < 2048 → erro sem expor a chave', () => {
    expect(() => loadJwtKeyRing({ AUTH_JWT_PRIVATE_KEY_PATH: path.join(DIR, 'nao-existe.pem') })).toThrow(/ilegível/)
    expect(() => loadJwtKeyRing({ AUTH_JWT_PRIVATE_KEY_PATH: pem('pub', 'rsa2048', 'public') })).toThrow(/ilegível|privada/)
    expect(() => loadJwtKeyRing({ AUTH_JWT_PRIVATE_KEY_PATH: pem('ec', 'ec') })).toThrow(/não é RSA/)
    expect(() => loadJwtKeyRing({ AUTH_JWT_PRIVATE_KEY_PATH: pem('small', 'rsa1024') })).toThrow(/1024 bits/)
    try { loadJwtKeyRing({ AUTH_JWT_PRIVATE_KEY_PATH: pem('pub2', 'rsa2048', 'public') }) } catch (e: any) { expect(e.message).not.toMatch(/BEGIN/) }
  })
  it("AUTH_JWT_KID obrigatório (sem o padrão 'default' do setes-api — D-AU16), aparado; kid fora do formato → erro", () => {
    const k = pem('k', 'rsa2048')
    expect(() => loadJwtKeyRing({ AUTH_JWT_PRIVATE_KEY_PATH: k })).toThrow(/AUTH_JWT_KID ausente ou inválido/)
    expect(() => loadJwtKeyRing({ AUTH_JWT_PRIVATE_KEY_PATH: k, AUTH_JWT_KID: 'default' })).toThrow(/kid NOVO/)
    expect(loadJwtKeyRing({ AUTH_JWT_PRIVATE_KEY_PATH: k, AUTH_JWT_KID: ' setes-2026-10 ' }).kid).toBe('setes-2026-10')
    expect(() => loadJwtKeyRing({ AUTH_JWT_PRIVATE_KEY_PATH: k, AUTH_JWT_KID: 'a b' })).toThrow(/AUTH_JWT_KID ausente ou inválido/)
  })
  it('AUTH_JWT_PUBLIC_KEYS: mal formada, kid repetido (inclusive o de assinatura) ou chave ilegível → erro', () => {
    const k = pem('k2', 'rsa2048'); const old = pem('old', 'rsa2048', 'public')
    const base = { AUTH_JWT_PRIVATE_KEY_PATH: k, AUTH_JWT_KID: 'assina' }
    expect(() => loadJwtKeyRing({ ...base, AUTH_JWT_PUBLIC_KEYS: old })).toThrow(/mal formada/)
    expect(() => loadJwtKeyRing({ ...base, AUTH_JWT_KID: 'a', AUTH_JWT_PUBLIC_KEYS: `a=${old}` })).toThrow(/repete o kid 'a'/)
    expect(() => loadJwtKeyRing({ ...base, AUTH_JWT_PUBLIC_KEYS: `x=${old},x=${old}` })).toThrow(/repete o kid 'x'/)
    expect(() => loadJwtKeyRing({ ...base, AUTH_JWT_PUBLIC_KEYS: `x=${path.join(DIR, 'nada.pem')}` })).toThrow(/'x' ilegível/)
  })
})

describe('assinatura e verificação', () => {
  it('token final: RS256 com o kid de assinatura, só os 3 campos da identidade (sem role — D-AU3); verificado devolve só eles', () => {
    const t = signFinalToken({ ...FINAL, role: 'super', extra: 'x' } as any)
    const { header, payload } = jwt.decode(t, { complete: true }) as any
    expect(header).toMatchObject({ alg: 'RS256', kid: process.env.AUTH_JWT_KID })
    expect(Object.keys(payload).sort()).toEqual(['exp', 'iat', 'institutionId', 'schemaName', 'userId'])
    expect(payload.role).toBeUndefined()
    expect(payload.exp - payload.iat).toBe(24 * 3600)
    expect(verifyFinalToken(t)).toEqual(FINAL)
  })
  it('marca própria: o de SELEÇÃO não vale como final e o final não vale como seleção', () => {
    const sel = signSelectionToken(7)
    expect(verifySelectionToken(sel)).toEqual({ userId: 7, iat: expect.any(Number) })   // D-EA7: o iat confere a sessão na seleção
    expect(() => verifyFinalToken(sel)).toThrow(/Token inválido/)
    expect(() => verifySelectionToken(signFinalToken(FINAL))).toThrow(/seleção inválido/)
    const { payload } = jwt.decode(sel, { complete: true }) as any
    expect(payload.scope).toBe(SELECTION_SCOPE)
    expect(payload.exp - payload.iat).toBe(5 * 60)
  })
  it('HS256 com o PEM público como segredo (confusão de algoritmo) → recusado', () => {
    const pub = createPublicKey(createPrivateKey(fs.readFileSync(process.env.AUTH_JWT_PRIVATE_KEY_PATH!, 'utf8'))).export({ type: 'spki', format: 'pem' }).toString()
    const forged = jwt.sign(FINAL, pub, { algorithm: 'HS256', keyid: process.env.AUTH_JWT_KID } as any)
    expect(() => verifyFinalToken(forged)).toThrow(/Token inválido/)
  })
  it('ROTAÇÃO: kid novo assina; o token do kid ANTERIOR (em AUTH_JWT_PUBLIC_KEYS) vale até expirar; kid retirado → recusado', () => {
    const oldPrivate = process.env.AUTH_JWT_PRIVATE_KEY_PATH!
    const oldToken = testToken(FINAL, { kid: 'test' })
    const oldPublic = path.join(DIR, 'old-test.public.pem')
    fs.writeFileSync(oldPublic, createPublicKey(createPrivateKey(fs.readFileSync(oldPrivate, 'utf8'))).export({ type: 'spki', format: 'pem' }))
    process.env.AUTH_JWT_PRIVATE_KEY_PATH = pem('novo', 'rsa2048'); process.env.AUTH_JWT_KID = 'novo'
    process.env.AUTH_JWT_PUBLIC_KEYS = `test=${oldPublic}`
    setJwtKeyRing(null)
    expect(assertJwtKeys()).toBe("RS256, kid 'novo' + 1 chave(s) anterior(es)")
    expect(verifyFinalToken(oldToken)).toEqual(FINAL)
    expect((jwt.decode(signFinalToken(FINAL), { complete: true }) as any).header.kid).toBe('novo')
    delete process.env.AUTH_JWT_PUBLIC_KEYS
    setJwtKeyRing(null)
    expect(() => verifyFinalToken(oldToken)).toThrow(/Token inválido/)
  })
  it('expirado → "Token expirado"; lixo/sem kid → "Token inválido" (401)', () => {
    expect(() => verifyFinalToken(testToken(FINAL, { expiresIn: -1 }))).toThrow(/Token expirado/)
    for (const t of ['', 'a.b.c', testToken(FINAL, { kid: null })]) {
      try { verifyFinalToken(t); throw new Error('passou') } catch (e: any) { expect(e).toMatchObject({ statusCode: 401, message: 'Token inválido' }) }
    }
  })
})
