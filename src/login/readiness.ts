import type { Pool } from 'mysql2/promise'
import { assertJwtKeys } from '../token/product-token'
import { assertResetCodeSecret } from '../credential/reset-secret'
import { assertPasswordPolicyReady } from '../credential/password-policy'
import { assertMailerReady, assertOpsAlertReady } from '../mail/mailer'
import { detectLockWaitSupport } from '../db/contention'
import { assertPasswordResetReady, assertLoginLockReady } from './auth.service'
import { assertCentralReadable } from './central-readiness'
import { centralDb } from '../db/central'
import { logger } from '../log'

export interface LoginReadinessDeps {
  jwtKeys:        () => string
  resetSecret:    () => string
  passwordPolicy: () => number
  mailer:         () => string
  opsAlert:       () => string
  lockWait:       (pool: Pick<Pool, 'query'>) => Promise<boolean>
  passwordReset:  () => Promise<string>
  loginLock:      () => Promise<string>
  central:        (pool: Pick<Pool, 'query'>) => Promise<string>
}

const realDeps: LoginReadinessDeps = {
  jwtKeys: assertJwtKeys,
  resetSecret: assertResetCodeSecret,
  passwordPolicy: assertPasswordPolicyReady,
  mailer: assertMailerReady,
  opsAlert: assertOpsAlertReady,
  lockWait: detectLockWaitSupport,
  passwordReset: assertPasswordResetReady,
  loginLock: assertLoginLockReady,
  central: assertCentralReadable,
}

/**
 * As conferências do LOGIN no boot (auth-api:AUTH.E2.P3) — as MESMAS que o setes-api faz no `server.ts` para o login, na ordem: chaves do
 * token (D-AU16), segredo PRÓPRIO do HMAC (D-AU17), lista de senhas comuns (D-EA5/A-EA9), nome do banco central, `FOR UPDATE WAIT`, as tabelas
 * da credencial (Q-PV38/D-RS4/D-EA2), o que o login lê no banco central (vw_user_link + GRANT), e o SMTP / e-mail da operação (obrigatórios
 * em PRODUÇÃO — D-RS5/D-EA4). Qualquer falha derruba o boot (quem chama fecha o pool). Roda DEPOIS do `boot()` (que não muda).
 */
export async function assertLoginReady(pool: Pick<Pool, 'query'>, deps: LoginReadinessDeps = realDeps): Promise<void> {
  logger.info(`JWT do produto: ${deps.jwtKeys()}`)
  logger.info(`Segredo do código de troca de senha: ${deps.resetSecret()}`)
  logger.info(`Política de senha: lista de senhas comuns com ${deps.passwordPolicy()} entradas`)
  logger.info(`Banco central: ${centralDb()}`)
  await deps.lockWait(pool)
  logger.info(`Pedido de troca de senha: ${await deps.passwordReset()}`)
  logger.info(`Limite por conta do login: ${await deps.loginLock()}`)
  logger.info(`Leitura central do login: ${await deps.central(pool)}`)
  logger.info(`E-mail (SMTP): ${deps.mailer()}`)
  logger.info(`E-mail da operação (alarmes): ${deps.opsAlert()}`)
  // gates do P3 (L8): em produção a origem do app é EXPLÍCITA — sem ela o CORS cairia em '*' (molde D-F146 das APIs fiscais)
  const cors = (process.env.CORS_ORIGIN ?? '').trim()
  if ((process.env.NODE_ENV ?? '').trim().toLowerCase() === 'production' && (!cors || cors === '*')) {
    throw new Error('Em produção a auth-api exige CORS_ORIGIN explícito (a origem do app web) — nunca vazio nem "*"')
  }
  logger.info(`CORS: ${cors || '* (fora de produção)'}`)
}
