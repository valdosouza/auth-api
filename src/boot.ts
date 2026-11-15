import type { Pool } from 'mysql2/promise'
import { AuthDbConfig, dbConfigFromEnv, portFromEnv } from './db/config'
import { createAuthPool, assertDbSessionInvariants } from './db/pool'
import { runMigrations, listMigrationFiles, MIGRATIONS_DIR } from './db/migrations'
import { assertAuthDatabase } from './db/check'
import { logger } from './log'

export interface BootDeps {
  runMigrations:  (cfg: AuthDbConfig, dir: string) => Promise<string[]>
  createPool:     (cfg: AuthDbConfig) => Pool
  assertDbSession:  (pool: Pool) => Promise<unknown>
  assertDatabase: typeof assertAuthDatabase
}

const realDeps: BootDeps = {
  runMigrations,
  createPool: createAuthPool,
  assertDbSession: assertDbSessionInvariants,
  assertDatabase: assertAuthDatabase,
}

/**
 * O boot da auth-api, na ordem: configuração (nome do banco conferido) → migrations no banco da casa → pool → invariantes da sessão →
 * conferência do banco. Qualquer passo que falha derruba o boot (o pool é fechado). Devolve o pool pronto e a porta.
 */
export async function boot(env: NodeJS.ProcessEnv = process.env, deps: BootDeps = realDeps, dir: string = MIGRATIONS_DIR)
  : Promise<{ pool: Pool; port: number; database: string }> {
  const cfg = dbConfigFromEnv(env)
  const port = portFromEnv(env)
  const files = listMigrationFiles(dir)
  const applied = await deps.runMigrations(cfg, dir)
  if (applied.length) logger.info('Migrations aplicadas no boot', { applied })
  const pool = deps.createPool(cfg)
  try {
    await deps.assertDbSession(pool)
    const { database, versions } = await deps.assertDatabase(pool, cfg.database, files)
    logger.info('Banco da auth-api conferido', { database, versions })
    return { pool, port, database }
  } catch (err) {
    await pool.end().catch(() => undefined)
    throw err
  }
}
