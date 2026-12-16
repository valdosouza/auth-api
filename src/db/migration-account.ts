import type { Pool } from 'mysql2/promise'
import { AuthDbConfig } from './config'

/** O nome da conta de migração da auth-api (`ops/grants.sql` §1b) — a única na lista positiva dos gatilhos da 004 e a do ato da credencial. */
export const MIGRATION_ACCOUNT = 'auth_api_migration'

/**
 * A conta de MIGRAÇÃO da auth-api (auth-api:AUTH.E2.P7.T7; D-AU50 (2); molde `setes-api src/migrations/migration-pool.ts` @ 9caec72). Dois
 * pools no boot: o do serviço (`DB_USER` — a `auth_api`, que depois da janela só tem SELECT, INSERT, UPDATE, DELETE e EXECUTE no banco da
 * casa) e um da conta de migração, que aplica as migrations, roda a sonda dos gatilhos do fato (o `information_schema.TRIGGERS` só mostra o
 * corpo a quem tem TRIGGER) e é fechado antes das estruturais.
 *
 * Sem `AUTH_DB_MIGRATION_USER`/`AUTH_DB_MIGRATION_PASSWORD` a auth-api NÃO sobe — nunca cai para `DB_USER` (a conta do serviço não tem
 * DDL depois da janela; cair para ela esconderia a falta até a 1ª migration). A MESMA conta nos dois papéis também é recusada.
 * Fica fora de `src/db/config.ts`, que está no pacote (os consumidores não sobem a auth-api).
 */
// Limite (gate A18 do P7, registrado): a senha da conta de migração mora no `.env` que a 3004 carrega e fica no `process.env` depois do
// boot; quem tomar o processo da 3004 vira a conta de migração (ALL no `auth_api`, inclusive a variável de re-sincronia da 005).
// Tirá-la do `process.env` não protege nada enquanto ela estiver no arquivo; o desenho que a separa do serviço é do DEPLOY.
export function migrationDbConfig(cfg: AuthDbConfig, env: NodeJS.ProcessEnv = process.env): AuthDbConfig {
  const user = (env.AUTH_DB_MIGRATION_USER ?? '').trim()
  const password = env.AUTH_DB_MIGRATION_PASSWORD ?? ''
  if (!user || !password) {
    throw new Error('AUTH_DB_MIGRATION_USER/AUTH_DB_MIGRATION_PASSWORD ausentes — sem a conta de migração a auth-api NÃO sobe '
      + '(nunca cai para DB_USER: a conta do serviço não tem DDL nem TRIGGER; ops/grants.sql §1b, AUTH.E2.P7.T7)')
  }
  if (user === cfg.user.trim()) {
    throw new Error(`AUTH_DB_MIGRATION_USER igual a DB_USER (${user}) — a conta de migração e a do serviço são DUAS contas (D-AU50)`)
  }
  // a conta é ESTA: a única na lista positiva dos gatilhos da 004 e da 005 (gates A8 e S12 do P7 — nem a administrativa, nem a
  // `setes_migration`, que a D-AU50 recusou para a auth-api)
  if (user !== MIGRATION_ACCOUNT) {
    throw new Error(`AUTH_DB_MIGRATION_USER é ${user}: a conta de migração da auth-api é a ${MIGRATION_ACCOUNT} (ops/grants.sql §1b, D-AU50)`)
  }
  return { host: cfg.host, port: cfg.port, user, password, database: cfg.database, connectionLimit: 1 }
}

/** A conta de migração conectou e é ela mesma (não a do serviço). Devolve o `CURRENT_USER()` para o log. */
export async function assertMigrationAccount(q: Pick<Pool, 'query'>, user: string): Promise<string> {
  const [rows] = await q.query<any[]>('SELECT CURRENT_USER() AS me')
  const me = String((rows as any[])[0]?.me ?? '')
  if (me.split('@')[0] !== user || user !== MIGRATION_ACCOUNT) {
    throw new Error(`a conta de migração conectou como ${me || 'desconhecida'}, não como ${MIGRATION_ACCOUNT}`)
  }
  return me
}
