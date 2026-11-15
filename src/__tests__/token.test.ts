import fs from 'fs'
import os from 'os'
import path from 'path'
import { createPublicKey, generateKeyPairSync, KeyObject } from 'crypto'
import jwt from 'jsonwebtoken'
import {
  loadJwtKeyRing, signFinalToken, verifyFinalTokenWithIat, setJwtKeyRing, signSelectionToken, verifySelectionToken,
  CONTRACT_TEST_KID, JwtKeyRing,
} from '../token/product-token'

/** AUTH.E2.P3.T1 — o token só com identidade, chave e `kid` da auth-api, e o vetor de contrato (D-AU3, D-AU16, D-AU19). */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-api-jwt-'))
function keyFile(name: string, bits = 2048): { file: string; key: KeyObject } {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: bits })
  const file = path.join(tmp, name)
  fs.writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }))
  return { file, key: privateKey }
}
const main = keyFile('auth.pem')
const old = keyFile('old.pem')
const oldPub = path.join(tmp, 'old.pub.pem')
fs.writeFileSync(oldPub, createPublicKey(old.key).export({ type: 'spki', format: 'pem' }))
const ENV = { AUTH_JWT_PRIVATE_KEY_PATH: main.file, AUTH_JWT_KID: 'auth-2026-11' } as NodeJS.ProcessEnv
let ring: JwtKeyRing

beforeAll(() => { ring = loadJwtKeyRing(ENV); setJwtKeyRing(ring) })
afterAll(() => { setJwtKeyRing(null); fs.rmSync(tmp, { recursive: true, force: true }) })

describe('chaves (D-AU16)', () => {
  it('exige chave privada e kid próprio', () => {
    expect(() => loadJwtKeyRing({})).toThrow(/AUTH_JWT_PRIVATE_KEY_PATH/)
    expect(() => loadJwtKeyRing({ AUTH_JWT_PRIVATE_KEY_PATH: main.file })).toThrow(/AUTH_JWT_KID/)
  })
  it("recusa o kid 'default' do setes-api e o kid de teste em produção", () => {
    expect(() => loadJwtKeyRing({ ...ENV, AUTH_JWT_KID: 'default' })).toThrow(/kid NOVO/)
    expect(() => loadJwtKeyRing({ ...ENV, AUTH_JWT_KID: CONTRACT_TEST_KID, NODE_ENV: 'production' })).toThrow(/só de teste/)
  })
  it('recusa chave fraca (< 2048 bits)', () => {
    const weak = keyFile('weak.pem', 1024)
    expect(() => loadJwtKeyRing({ ...ENV, AUTH_JWT_PRIVATE_KEY_PATH: weak.file })).toThrow(/2048/)
  })
  it('a rotação aceita a chave anterior e não repete kid', () => {
    const r = loadJwtKeyRing({ ...ENV, AUTH_JWT_PUBLIC_KEYS: `velho=${oldPub}` })
    expect([...r.publicKeys.keys()]).toEqual(['auth-2026-11', 'velho'])
    expect(() => loadJwtKeyRing({ ...ENV, AUTH_JWT_PUBLIC_KEYS: `auth-2026-11=${oldPub}` })).toThrow(/repete/)
  })
})

describe('token final só com identidade (D-AU3)', () => {
  it('não leva role; leva kid, iat e exp de 24 h', () => {
    const t = signFinalToken({ institutionId: 3, userId: 7, schemaName: 'setes_x' })
    const d = jwt.decode(t, { complete: true }) as any
    expect(d.header).toMatchObject({ alg: 'RS256', kid: 'auth-2026-11' })
    expect(Object.keys(d.payload).sort()).toEqual(['exp', 'iat', 'institutionId', 'schemaName', 'userId'])
    expect(d.payload.exp - d.payload.iat).toBe(24 * 3600)
    expect(verifyFinalTokenWithIat(t).identity).toEqual({ institutionId: 3, userId: 7, schemaName: 'setes_x' })
  })
  it('o role de um token legado é tolerado e IGNORADO (D-AU19)', () => {
    const t = jwt.sign({ institutionId: 3, userId: 7, schemaName: 'setes_x', role: 'super' }, main.key, { algorithm: 'RS256', keyid: 'auth-2026-11', expiresIn: '1h' })
    const v = verifyFinalTokenWithIat(t)
    expect(v.identity).toEqual({ institutionId: 3, userId: 7, schemaName: 'setes_x' })
    expect(v.identity).not.toHaveProperty('role')
  })
  it.each([
    ['sem kid', () => jwt.sign({ institutionId: 1, userId: 1, schemaName: 'setes_x' }, main.key, { algorithm: 'RS256', expiresIn: '1h' })],
    ['kid desconhecido', () => jwt.sign({ institutionId: 1, userId: 1, schemaName: 'setes_x' }, main.key, { algorithm: 'RS256', keyid: 'outro', expiresIn: '1h' })],
    ['sem exp', () => jwt.sign({ institutionId: 1, userId: 1, schemaName: 'setes_x' }, main.key, { algorithm: 'RS256', keyid: 'auth-2026-11' })],
    ['HS256', () => jwt.sign({ institutionId: 1, userId: 1, schemaName: 'setes_x' }, 'segredo', { algorithm: 'HS256', keyid: 'auth-2026-11', expiresIn: '1h' })],
    ['schema fora do padrão', () => jwt.sign({ institutionId: 1, userId: 1, schemaName: 'outro' }, main.key, { algorithm: 'RS256', keyid: 'auth-2026-11', expiresIn: '1h' })],
    ['assinado pela chave do setes-api (outra privada)', () => jwt.sign({ institutionId: 1, userId: 1, schemaName: 'setes_x' }, old.key, { algorithm: 'RS256', keyid: 'auth-2026-11', expiresIn: '1h' })],
  ])('recusa token %s', (_n, mk) => {
    expect(() => verifyFinalTokenWithIat(mk())).toThrow(/Token/)
  })
  it('token de seleção não autentica e o final não seleciona', () => {
    const sel = signSelectionToken(7)
    expect(() => verifyFinalTokenWithIat(sel)).toThrow()
    expect(verifySelectionToken(sel).userId).toBe(7)
    expect(() => verifySelectionToken(signFinalToken({ institutionId: 1, userId: 7, schemaName: 'setes_x' }))).toThrow(/seleção/)
  })
})

describe('vetor de contrato (D-AU19)', () => {
  const file = path.resolve(__dirname, '..', '..', 'contract', 'token-vector.json')
  const v = JSON.parse(fs.readFileSync(file, 'utf8'))
  const vring: JwtKeyRing = {
    kid: v.kid, privateKey: null as any, publicKeys: new Map([[v.kid, createPublicKey(v.publicKeyPem)]]),
  }
  const now = { clockTimestamp: v.iat + 60 }
  it('é só de teste e não traz chave privada', () => {
    expect(v.kid).toBe(CONTRACT_TEST_KID)
    expect(JSON.stringify(v)).not.toMatch(/PRIVATE KEY/)
  })
  it('o token final sem role e o legado com role são aceitos; o role nunca sai', () => {
    expect(verifyFinalTokenWithIat(v.cases.final_sem_role.token, now, vring).identity).toEqual(v.claims)
    const legado = verifyFinalTokenWithIat(v.cases.final_com_role_legado.token, now, vring).identity
    expect(legado).toEqual(v.claims)
    expect(legado).not.toHaveProperty('role')
  })
  it('a seleção e o token sem iat são recusados como final', () => {
    expect(() => verifyFinalTokenWithIat(v.cases.selecao.token, now, vring)).toThrow()
    expect(() => verifyFinalTokenWithIat(v.cases.final_sem_iat.token, now, vring)).toThrow()
  })
})
