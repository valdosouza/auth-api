/**
 * Assinador de TESTE do token (molde `setes-api/src/test-setup/test-token.ts`): RS256 com a chave e o `kid` de teste do setup global
 * (`./env`) — o mesmo par que a auth-api verifica. As opções forjam os casos que têm de ser recusados.
 */
import fs from 'fs'
import jwt, { SignOptions } from 'jsonwebtoken'

export interface TestTokenOptions {
  expiresIn?: string | number
  /** `kid` do cabeçalho; `null` = sem kid. Padrão: o kid de teste (AUTH_JWT_KID). */
  kid?: string | null
  /** Caminho de OUTRA chave privada (padrão: a de teste do ambiente). */
  keyPath?: string
}

export function testToken(payload: object, opts: TestTokenOptions = {}): string {
  const key = fs.readFileSync(opts.keyPath ?? process.env.AUTH_JWT_PRIVATE_KEY_PATH!, 'utf8')
  const kid = opts.kid === undefined ? process.env.AUTH_JWT_KID : opts.kid
  const options: SignOptions = { algorithm: 'RS256', expiresIn: (opts.expiresIn ?? '1h') as any }
  if (kid) options.keyid = kid
  return jwt.sign(payload, key, options)
}

/** `Bearer <token final>` — atalho dos testes de rota (só a identidade — D-AU3). */
export function bearer(payload: { institutionId: number; userId: number; schemaName: string }): string {
  return `Bearer ${testToken(payload)}`
}
