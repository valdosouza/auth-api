import type { Pool } from 'mysql2/promise'
import { AuthDbConfig, dbConfigFromEnv, portFromEnv } from './db/config'
import { createAuthPool, assertDbSessionInvariants } from './db/pool'
import { migrationDbConfig, assertMigrationAccount } from './db/migration-account'
import { runMigrations, listMigrationFiles, MIGRATIONS_DIR } from './db/migrations'
import { assertAuthDatabase } from './db/check'
import { assertCredentialDomainEnforced } from './db/credential-schema'
import { assertAccessWriteCutoverInstalled } from './access-write/cutover-probe'
import { grantStructuralInterfacesToActive } from './license/license'
import { logger } from './log'

export interface BootDeps {
  runMigrations:  (cfg: AuthDbConfig, dir: string) => Promise<string[]>
  createPool:     (cfg: AuthDbConfig) => Pool
  assertDbSession:  (pool: Pool) => Promise<unknown>
  assertDatabase: typeof assertAuthDatabase
  assertDomain:   (pool: Pool) => Promise<void>
  /** auth-api:AUTH.E2.P7.T7 (D-AU50): o pool da conta de MIGRAÇÃO, aberto só para a sonda dos gatilhos e fechado antes das estruturais. */
  createMigrationPool: (cfg: AuthDbConfig) => Pool
  assertMigrationAccount: (pool: Pool, user: string) => Promise<string>
  /** auth-api:AUTH.E2.P4 (mudança 2): o fato da janela de escrita do acesso (linha, gatilhos pelo nome e corpo, CHECKs) — pela conta de
   *  migração desde o AUTH.E2.P7.T7 (o `information_schema.TRIGGERS` só mostra o corpo a quem tem TRIGGER). */
  assertCutover:  (pool: Pool) => Promise<string>
  /** auth-api:AUTH.E2.P4.T4 (mudança 8): as estruturais que faltam a cada estabelecimento ativo — só com o fato da janela. */
  grantStructural: (pool: Pool) => Promise<string>
}

const realDeps: BootDeps = {
  runMigrations,
  createPool: createAuthPool,
  assertDbSession: assertDbSessionInvariants,
  assertDatabase: assertAuthDatabase,
  assertDomain: assertCredentialDomainEnforced,
  createMigrationPool: createAuthPool,
  assertMigrationAccount,
  assertCutover: assertAccessWriteCutoverInstalled,
  grantStructural: grantStructuralInterfacesToActive,
}

/**
 * O boot da auth-api, na ordem: configuração (nome do banco conferido; a conta de MIGRAÇÃO presente e diferente da do serviço — AUTH.E2.P7.T7)
 * → migrations no banco da casa, pela conta de migração → pool do serviço → invariantes da sessão → conferência do banco → o motor aplica o
 * domínio da credencial (sondas, AUTH.E2.P2) → pool da conta de migração → ela é ela mesma → o fato da janela de escrita do acesso está
 * instalado (AUTH.E2.P4), por ela → o pool de migração FECHA → as estruturais que faltam a cada estabelecimento ativo, só com o fato
 * (AUTH.E2.P4.T4), pelo pool do serviço. Qualquer passo que falha derruba o boot (os pools são fechados). Devolve o pool do serviço pronto.
 */
export async function boot(env: NodeJS.ProcessEnv = process.env, deps: BootDeps = realDeps, dir: string = MIGRATIONS_DIR)
  : Promise<{ pool: Pool; port: number; database: string }> {
  const cfg = dbConfigFromEnv(env)
  const migrationCfg = migrationDbConfig(cfg, env)
  const port = portFromEnv(env)
  const files = listMigrationFiles(dir)
  const applied = await deps.runMigrations(migrationCfg, dir)
  if (applied.length) logger.info('Migrations aplicadas no boot', { applied, account: migrationCfg.user })
  const pool = deps.createPool(cfg)
  let migrationPool: Pool | null = null
  try {
    await deps.assertDbSession(pool)
    const { database, versions } = await deps.assertDatabase(pool, cfg.database, files)
    await deps.assertDomain(pool)
    migrationPool = deps.createMigrationPool(migrationCfg)
    const migrationAccount = await deps.assertMigrationAccount(migrationPool, migrationCfg.user)
    const cutover = await deps.assertCutover(migrationPool)
    const closing = migrationPool
    migrationPool = null
    await closing.end()
    logger.info('Banco da auth-api conferido', { database, versions, cutover, migrationAccount })
    const structural = await deps.grantStructural(pool)
    logger.info('Estruturais do boot (D-TM29)', { structural })
    return { pool, port, database }
  } catch (err) {
    await migrationPool?.end().catch(() => undefined)
    await pool.end().catch(() => undefined)
    throw err
  }
}
