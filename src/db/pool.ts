import type { Pool } from 'mysql2/promise'
import { createStrictPool, assertSessionInvariants } from 'setes-db/session'
import { logger } from '../log'
import { AuthDbConfig, assertAuthDbName } from './config'

/**
 * Pool da auth-api sobre a biblioteca `setes-db` (auth-api:AUTH.E2.P8, PM-3): os invariantes da casa (PADROES_BANCO §9/§10/§11.11 —
 * REPEATABLE READ, sessão em UTC, sessão ESTRITA sem modo proibido, conexão que não os recebe é DESTRUÍDA) são da biblioteca e não se
 * configuram. Aqui fica o que é da auth-api: a guarda do nome do banco (`auth_api` ou a descartável `auth_api_adv*`), as opções do pool
 * (10/100, sem `decimalNumbers` — as que a auth-api sempre usou) e o alarme no logger do serviço.
 * O banco default é o `auth_api` — a auth-api não escreve em nenhum outro banco seu (ops/grants.sql).
 */
export function createAuthPool(cfg: AuthDbConfig): Pool {
  assertAuthDbName(cfg.database)
  return createStrictPool(
    {
      host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, database: cfg.database,
      connectionLimit: cfg.connectionLimit ?? 10,
      queueLimit: 100,
      decimalNumbers: false,
    },
    {
      onInvariantViolation: v => logger.error(v.message, { err: v.err instanceof Error ? v.err.message : String(v.err) }),
    },
  )
}

/** Boot: REPEATABLE READ, UTC, sessão estrita sem proibido e servidor limpo — falha alto. Alias local (SETES-DB#2, rec. 7). */
export const assertDbSessionInvariants: (pool: Pick<Pool, 'query'>) => Promise<{ isolation: string; timeZone: string; sqlMode: string }> =
  assertSessionInvariants
