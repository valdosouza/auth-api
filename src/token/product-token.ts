import fs from 'fs'
import { isTenantSchema } from '../db/tenant-schema'
import { createPrivateKey, createPublicKey, KeyObject } from 'crypto'
import jwt, { JwtHeader } from 'jsonwebtoken'
import { HttpError, ErrorCodes } from '../http/errors'

/**
 * O TOKEN do produto, emitido pela auth-api (auth-api:AUTH.E2.P3; D-AU1, D-AU3, D-AU16, D-AU19). Molde: `setes-api/src/shared/auth/
 * product-token.ts` (RS256 com `kid`, HS256 recusado por construção, dois tokens com marca própria), com três diferenças decididas:
 *  - D-AU3: o token FINAL leva só a IDENTIDADE `{ institutionId, userId, schemaName }` (+ `kid`, `iat`, `exp`) — o `role` SAIU; perfil e
 *    "sou admin/super" vêm da leitura VIVA (`vw_user_link` hoje, `GET /v1/access` no P5). Na verificação, um `role` presente é TOLERADO e
 *    IGNORADO (D-AU19 — transição: o setes-api emite com `role` até a janela).
 *  - D-AU16: chave privada NOVA e `kid` NOVO da auth-api — `AUTH_JWT_PRIVATE_KEY_PATH` / `AUTH_JWT_KID` (obrigatório; o `kid` 'default' do
 *    setes-api é recusado); a privada do setes-api nunca é lida aqui. `AUTH_JWT_PUBLIC_KEYS` ("kid=caminho.pem,…") = chaves ANTERIORES
 *    aceitas na verificação durante uma rotação.
 *  - D-AU17: nenhum segredo é derivado desta chave (o HMAC dos códigos de troca tem segredo próprio — `src/credential/reset-secret.ts`).
 * Token sem `kid`, com `kid` desconhecido ou sem `exp` = 401.
 */
export const JWT_ALGORITHM = 'RS256' as const
export const FINAL_TOKEN_TTL = '24h'
export const FINAL_TOKEN_TTL_SECONDS = 24 * 3600
export const SELECTION_TOKEN_TTL = '5m'
export const SELECTION_SCOPE = 'select-institution'
/** O `kid` do vetor de contrato — par de chaves SÓ DE TESTE; nunca aceito na configuração de produção (o boot recusa). */
export const CONTRACT_TEST_KID = 'auth-api-contract-test'

const KID_RE = /^[A-Za-z0-9._-]{1,64}$/
/** Produção pela MESMA regra do mailer (espaços e caixa normalizados — gates do P3: 'Production' não pode soltar o kid de teste). */
const isProductionEnv = (env: NodeJS.ProcessEnv) => (env.NODE_ENV ?? '').trim().toLowerCase() === 'production'

/** A identidade do token final (D-AU3). */
export interface TokenIdentity {
  institutionId: number
  userId: number
  schemaName: string
}

export interface JwtKeyRing {
  kid: string
  privateKey: KeyObject
  publicKeys: ReadonlyMap<string, KeyObject>
}

function rsaKey(key: KeyObject, what: string): KeyObject {
  if (key.asymmetricKeyType !== 'rsa') throw new Error(`${what}: a chave não é RSA (RS256)`)
  const bits = key.asymmetricKeyDetails?.modulusLength ?? 0
  if (bits < 2048) throw new Error(`${what}: chave RSA de ${bits} bits — o mínimo é 2048`)
  return key
}

/** Lê e confere as chaves do ambiente. Lança erro com a instrução (nunca com o conteúdo da chave). */
export function loadJwtKeyRing(env: NodeJS.ProcessEnv = process.env): JwtKeyRing {
  const privatePath = String(env.AUTH_JWT_PRIVATE_KEY_PATH ?? '').trim()
  if (!privatePath) throw new Error('Configure AUTH_JWT_PRIVATE_KEY_PATH — a chave PRIVADA RS256 da auth-api (D-AU16), nunca a do setes-api')
  let privateKey: KeyObject
  try {
    privateKey = createPrivateKey(fs.readFileSync(privatePath, 'utf8'))
  } catch (err: any) {
    throw new Error(`AUTH_JWT_PRIVATE_KEY_PATH ilegível ou não é uma chave privada PEM (${err?.code ?? 'erro'})`)
  }
  rsaKey(privateKey, 'AUTH_JWT_PRIVATE_KEY_PATH')
  const kid = String(env.AUTH_JWT_KID ?? '').trim()
  if (!KID_RE.test(kid)) throw new Error('AUTH_JWT_KID ausente ou inválido — letras, dígitos, ponto, hífen ou sublinhado (até 64)')
  if (kid === 'default') throw new Error("AUTH_JWT_KID 'default' é o kid do setes-api — a auth-api assina com kid NOVO (D-AU16)")
  if (kid === CONTRACT_TEST_KID && isProductionEnv(env)) throw new Error('o kid do vetor de contrato é só de teste')
  const publicKeys = new Map<string, KeyObject>([[kid, createPublicKey(privateKey)]])
  const extra = String(env.AUTH_JWT_PUBLIC_KEYS ?? '').trim()
  for (const part of extra ? extra.split(',').map(s => s.trim()).filter(Boolean) : []) {
    const i = part.indexOf('=')
    const k = i > 0 ? part.slice(0, i).trim() : ''
    if (!KID_RE.test(k)) throw new Error('AUTH_JWT_PUBLIC_KEYS mal formada — use "kid=caminho.pem,…"')
    if (publicKeys.has(k)) throw new Error(`AUTH_JWT_PUBLIC_KEYS repete o kid '${k}'`)
    if (k === CONTRACT_TEST_KID && isProductionEnv(env)) throw new Error('o kid do vetor de contrato é só de teste')
    let pub: KeyObject
    try {
      pub = createPublicKey(fs.readFileSync(part.slice(i + 1).trim(), 'utf8'))
    } catch (err: any) {
      throw new Error(`AUTH_JWT_PUBLIC_KEYS: chave '${k}' ilegível ou não é PEM (${err?.code ?? 'erro'})`)
    }
    publicKeys.set(k, rsaKey(pub, `AUTH_JWT_PUBLIC_KEYS '${k}'`))
  }
  return { kid, privateKey, publicKeys }
}

let ring: JwtKeyRing | null = null
function keyRing(): JwtKeyRing {
  return (ring ??= loadJwtKeyRing())
}
/** Testes / troca de chave em runtime. */
export function setJwtKeyRing(r: JwtKeyRing | null): void {
  ring = r
}

/** Boot: carrega e confere as chaves — o serviço NÃO sobe sem elas. Devolve o resumo para o log (nunca a chave). */
export function assertJwtKeys(): string {
  const r = keyRing()
  return `RS256, kid '${r.kid}'${r.publicKeys.size > 1 ? ` + ${r.publicKeys.size - 1} chave(s) anterior(es)` : ''}`
}

function sign(payload: object, expiresIn: string, r: JwtKeyRing = keyRing()): string {
  return jwt.sign(payload, r.privateKey, { algorithm: JWT_ALGORITHM, keyid: r.kid, expiresIn: expiresIn as any })
}

/** Token FINAL (login, seleção, troca de estabelecimento) — só a identidade (D-AU3). */
export function signFinalToken(p: TokenIdentity, ttl: string = FINAL_TOKEN_TTL, r?: JwtKeyRing): string {
  return sign({ institutionId: p.institutionId, userId: p.userId, schemaName: p.schemaName }, ttl, r)
}

/** A janela do token final — o `iat` (autenticação) e o `exp` que um token RENOVADO herda. */
export interface TokenTimes { iat: number; exp: number }

/**
 * Token FINAL com o `iat` e o `exp` HERDADOS (re-gate adversarial do P3, M — "renovar não lava a sessão"): a troca de estabelecimento herda os
 * do token que a autoriza e a seleção os do login; a sessão nunca passa das 24 h do login (decisão 19 da Fase 1: "TTL 24h, sem refresh") e a
 * revogação pela senha (D-EA7, `iat` × instante) vale para o token renovado em TODOS os verificadores — um token cunhado no mesmo segundo da
 * troca de senha não se renova para sempre.
 */
export function signFinalTokenAt(p: TokenIdentity, t: TokenTimes, r: JwtKeyRing = keyRing()): string {
  if (!isPositiveInt(t.iat) || !isPositiveInt(t.exp) || t.exp <= t.iat || t.exp - t.iat > 24 * 3600) {
    throw new Error(`janela do token inválida (iat ${t.iat}, exp ${t.exp})`)
  }
  return jwt.sign({ institutionId: p.institutionId, userId: p.userId, schemaName: p.schemaName, iat: t.iat, exp: t.exp }, r.privateKey,
    { algorithm: JWT_ALGORITHM, keyid: r.kid })
}

export function signSelectionToken(userId: number): string {
  return sign({ userId, scope: SELECTION_SCOPE }, SELECTION_TOKEN_TTL)
}

const unauthorized = (msg: string) => new HttpError(401, msg, undefined, ErrorCodes.UNAUTHORIZED)

function verified(token: string, opts: { clockTimestamp?: number } = {}, r: JwtKeyRing = keyRing()): Record<string, unknown> {
  const decoded = jwt.decode(String(token ?? ''), { complete: true }) as { header: JwtHeader } | null
  if (!decoded || typeof decoded !== 'object' || !decoded.header) throw unauthorized('Token inválido')
  const kid = decoded.header.kid
  const key = kid ? r.publicKeys.get(kid) : undefined
  if (!key) throw unauthorized('Token inválido')
  try {
    const payload = jwt.verify(token, key, { algorithms: [JWT_ALGORITHM], clockTimestamp: opts.clockTimestamp })
    if (!payload || typeof payload !== 'object') throw unauthorized('Token inválido')
    if (!Number.isFinite((payload as any).exp)) throw unauthorized('Token inválido')
    return payload as Record<string, unknown>
  } catch (err: any) {
    if (err instanceof HttpError) throw err
    throw unauthorized(err?.name === 'TokenExpiredError' ? 'Token expirado' : 'Token inválido')
  }
}

const isPositiveInt = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0

/**
 * O token final + o `iat`. Aceita com e sem `role` (D-AU19 — tolerado e IGNORADO: nunca devolvido, nunca lido). Token sem `iat` inteiro =
 * 401 (a revogação pela senha compara o `iat` — D-EA7).
 */
export function verifyFinalTokenWithIat(token: string, opts: { clockTimestamp?: number } = {}, r?: JwtKeyRing)
  : { identity: TokenIdentity; iat: number; exp: number } {
  const p = verified(token, opts, r)
  const ok = p.scope === undefined
    && isPositiveInt(p.institutionId)
    && Number.isSafeInteger(p.userId) && (p.userId as number) >= 0
    && isTenantSchema(p.schemaName)                                    // o validador ÚNICO (AUTH.E2.P4, mudança 3)
  if (!ok) throw unauthorized('Token inválido')
  if (!isPositiveInt(p.iat)) throw unauthorized('Token inválido')
  return {
    identity: { institutionId: p.institutionId as number, userId: p.userId as number, schemaName: p.schemaName as string },
    iat: p.iat as number, exp: p.exp as number,
  }
}

/** Token de SELEÇÃO — só o usuário e a marca; o token final NÃO serve. */
export function verifySelectionToken(token: string): { userId: number; iat: number } {
  const p = verified(token)
  if (p.scope !== SELECTION_SCOPE || p.institutionId !== undefined || !isPositiveInt(p.userId) || !isPositiveInt(p.iat)) {
    throw unauthorized('Token de seleção inválido')
  }
  return { userId: p.userId as number, iat: p.iat as number }
}
