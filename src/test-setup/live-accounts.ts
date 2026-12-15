/**
 * As contas da suíte AO VIVO (auth-api:AUTH.E2.P7.T7, D-AU50) — só testes, fora do build (`tsconfig.build.json` exclui `src/test-setup`).
 *  - a de MIGRAÇÃO `auth_api_migration` (`ops/grants.sql` §1b): a única na lista positiva dos gatilhos da 004 — grava o fato da janela e
 *    roda o ato da credencial sem carimbo; a senha vem de `AUTH_LIVE_MIGRATION_PASSWORD` (o `.env` da worktree, criada com o "vai");
 *  - a de TESTE sem DDL `auth_api_adv_exec` (§2d (c)): só DML nas cópias; a senha vem de `AUTH_LIVE_EXEC_PASSWORD`.
 * A conta administrativa da suíte (`AUTH_LIVE_ADMIN_*`) segue criando e apagando as cópias.
 */
import mysql, { Connection } from 'mysql2/promise'
import { MIGRATION_ACCOUNT } from '../db/migration-account'

export const LIVE_HOST = process.env.DB_HOST ?? '127.0.0.1'
export const LIVE_PORT = Number(process.env.DB_PORT ?? 3306)
export const EXEC_ACCOUNT = 'auth_api_adv_exec'

export function liveMigrationAccount(): { user: string; password: string } {
  const password = process.env.AUTH_LIVE_MIGRATION_PASSWORD ?? ''
  if (!password) throw new Error('AUTH_LIVE_MIGRATION_PASSWORD ausente no .env — a conta de migração do dev (ops/grants.sql §1b, AUTH.E2.P7.T7)')
  return { user: MIGRATION_ACCOUNT, password }
}

export function liveExecAccount(): { user: string; password: string } {
  const password = process.env.AUTH_LIVE_EXEC_PASSWORD ?? ''
  if (!password) throw new Error('AUTH_LIVE_EXEC_PASSWORD ausente no .env — a conta de teste sem DDL do dev (ops/grants.sql §2d (c))')
  return { user: EXEC_ACCOUNT, password }
}

/** O ambiente do boot real numa cópia: a conta de migração ao lado da do serviço (sem ela o boot não sobe). */
export function migrationEnv(): NodeJS.ProcessEnv {
  const m = liveMigrationAccount()
  return { AUTH_DB_MIGRATION_USER: m.user, AUTH_DB_MIGRATION_PASSWORD: m.password }
}

/** Uma conexão da conta de migração (sessão em UTC, `dateStrings`), no banco [database] se dado. */
export async function migrationConnection(database?: string): Promise<Connection> {
  const m = liveMigrationAccount()
  const c = await mysql.createConnection({ host: LIVE_HOST, port: LIVE_PORT, user: m.user, password: m.password, database, dateStrings: true })
  await c.query(`SET time_zone = '+00:00'`)
  return c
}

/** O ATO da janela numa cópia: grava o fato pela conta de migração (a única que o gatilho da 004 deixa gravar). */
export async function writeCutoverFact(database: string): Promise<void> {
  if (!/^auth_api_adv[a-z0-9_]*$/.test(database)) throw new Error(`o fato só se grava numa cópia auth_api_adv*: ${database}`)
  const c = await migrationConnection()
  try {
    await c.query(`UPDATE \`${database}\`.tb_access_write_cutover SET cutover_at = UTC_TIMESTAMP() WHERE id = 1`)
  } finally {
    await c.end()
  }
}
