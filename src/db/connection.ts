import type { Pool, PoolConnection } from 'mysql2/promise'
import { createAuthPool } from './pool'
import { dbConfigFromEnv } from './config'

/**
 * A CONEXÃO das peças do login (auth-api:AUTH.E2.P3) — módulo NOVO ao lado de `src/db/*` (que este passo não muda): o pool ESTRITO da casa
 * (`createAuthPool(dbConfigFromEnv())` — REPEATABLE READ, UTC, sessão estrita), criado na 1ª chamada (lazy). Molde: `setes-api/src/shared/db/
 * connection.ts` (o `default` com `query`/`getConnection`) — para que os testes portados do setes-api dublem `../db/connection` do mesmo jeito.
 * O servidor entrega o pool do boot por `setPool` (um pool só por processo); o script do Super e a suíte ao vivo usam o lazy pelo ambiente.
 */
let current: Pool | null = null

export function getPool(): Pool {
  return (current ??= createAuthPool(dbConfigFromEnv()))
}

/** O servidor (pool do boot) e os testes ao vivo. `null` esquece o atual sem fechá-lo. */
export function setPool(pool: Pool | null): void {
  current = pool
}

/** Fecha o pool atual (scripts e testes). */
export async function endPool(): Promise<void> {
  const p = current
  current = null
  if (p) await p.end()
}

/** O `default` com a forma do pool (molde do setes-api): delega ao pool atual. */
const pool = {
  query: ((...args: unknown[]) => (getPool().query as (...a: unknown[]) => unknown)(...args)) as Pool['query'],
  getConnection: (): Promise<PoolConnection> => getPool().getConnection(),
  end: (): Promise<void> => endPool(),
}

export type Queryable = Pick<Pool, 'query'>
export default pool
