import type { Pool } from 'mysql2/promise'
import { assertMigrationsUpToDate } from 'setes-db/migrations'
import { assertAuthDbName } from './config'
import { MIGRATIONS_PROJECT, MigrationFile } from './migrations'

/**
 * A conferência do banco no boot (AUTH.E2.P1.T1), sobre a biblioteca `setes-db` (AUTH.E2.P8): o nome é `auth_api` ou a cópia descartável
 * (guarda da auth-api, D-AU4), a conexão está no banco PEDIDO, o banco tem `_migrations` e ali estão TODAS as migrations deste código, com
 * o mesmo nome, e nenhuma que ele não conheça. Qualquer diferença = o serviço não sobe.
 */
export async function assertAuthDatabase(
  pool: Pick<Pool, 'query'>, expected: string, files: MigrationFile[],
): Promise<{ database: string; versions: string[] }> {
  assertAuthDbName(expected)
  return assertMigrationsUpToDate(pool, { database: expected, project: MIGRATIONS_PROJECT, files })
}
