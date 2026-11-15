import { createHmac } from 'crypto'

/**
 * O SEGREDO do HMAC dos códigos de troca de senha (auth-api:AUTH.E2.P3; D-AU17 — "Segredo próprio (a)"). No setes-api ele é DERIVADO da
 * chave privada do token (`deriveProductSecret('password-reset-code:v1')`, HKDF); aqui é PRÓPRIO — girar a chave do token deixa de matar os
 * códigos abertos. NUNCA derivado da chave do token (nem lido dela).
 *   `AUTH_RESET_CODE_SECRET` = base64 (padrão, canônico) de ≥ 32 bytes aleatórios — fora do banco e do repositório (só no `.env`/`secrets/`).
 *   O boot recusa ausente, curto ou fora da forma (`assertResetCodeSecret`).
 * Consequência aceita pela D-AU17: na virada da janela os códigos abertos emitidos pelo setes-api (válidos por 15 min) deixam de conferir.
 * Gerar: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
 */
export const RESET_SECRET_MIN_BYTES = 32

export function loadResetCodeSecret(env: NodeJS.ProcessEnv = process.env): Buffer {
  const raw = String(env.AUTH_RESET_CODE_SECRET ?? '').trim()
  if (!raw) throw new Error('Configure AUTH_RESET_CODE_SECRET — o segredo PRÓPRIO do HMAC dos códigos de troca de senha (D-AU17), base64 de ≥ 32 bytes')
  const buf = Buffer.from(raw, 'base64')
  // base64 CANÔNICO: reescrever tem de dar o MESMO texto (o decodificador do Node ignora caractere estranho em silêncio)
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw) || buf.toString('base64') !== raw) {
    throw new Error('AUTH_RESET_CODE_SECRET não é base64 canônico (padrão, com "=") — gere com crypto.randomBytes(32).toString("base64")')
  }
  if (buf.length < RESET_SECRET_MIN_BYTES) {
    throw new Error(`AUTH_RESET_CODE_SECRET curto: ${buf.length} bytes — o mínimo é ${RESET_SECRET_MIN_BYTES} (D-AU17)`)
  }
  return buf
}

let secret: Buffer | null = null
function current(): Buffer {
  return (secret ??= loadResetCodeSecret())
}

/** Testes / troca em runtime (`null` = reler do ambiente na próxima chamada). */
export function setResetCodeSecret(s: Buffer | null): void {
  secret = s
}

/** Boot: carrega e confere — o serviço NÃO sobe sem ele. Devolve o resumo (nunca o segredo). */
export function assertResetCodeSecret(): string {
  return `ok (${current().length} bytes, próprio — D-AU17)`
}

/**
 * O HMAC de um código de troca: `userId:seq:hash da senha:e-mail de login:código` (o MESMO formato do setes-api — sql/67), com o segredo
 * próprio. Trocar a senha ou o e-mail de login invalida o código aberto sem chamada de revogação.
 */
export function passwordResetHmac(userId: number, seq: number, passwordHash: string | null, loginEmail: string, code: string): string {
  return createHmac('sha256', current())
    .update(`${userId}:${seq}:${passwordHash ?? ''}:${loginEmail}:${code}`)
    .digest('hex')
}
