import path from 'path'
import { runMigrations as runHouseMigrations, listMigrationFiles as listHouseMigrationFiles, MigrationFile } from 'setes-db/migrations'
import { logger } from '../log'
import { AuthDbConfig, assertAuthDbName } from './config'

/**
 * Executor de migrations do banco `auth_api` sobre a biblioteca `setes-db` (auth-api:AUTH.E2.P8, PM-3). A biblioteca faz a disciplina da
 * casa (PADROES_BANCO §11 regras 2 e 14): `_migrations (project, version)`, trava nomeada `<banco>:migrations`, conexão PRÓPRIA na sessão
 * estrita conferida antes e depois de cada arquivo (D-NE173), versão repetida, nome fora do padrão ou versão aplicada com OUTRO nome = falha
 * alta. Aqui fica o que é da auth-api: o namespace `auth-api`, a pasta das migrations, a guarda do nome do banco e o logger.
 */
export {
  splitStatements, assertAppliedMatchFiles, MIGRATIONS_TABLE_DDL,
} from 'setes-db/migrations'
export type { MigrationFile } from 'setes-db/migrations'

export const MIGRATIONS_PROJECT = 'auth-api'
/**
 * A pasta ao lado do código que roda: `src/migrations/sql` pelo `tsx` (src/db) e `dist/migrations/sql` pelo `node` (dist/db), que o
 * `npm run build` copia (`scripts/copy-migrations.mjs`) — o serviço sobe de uma cópia SEM `src` (auth-api:AUTH.E2.P7.T9, D-AU49).
 */
export const MIGRATIONS_DIR = path.resolve(__dirname, '..', 'migrations', 'sql')

/** Os arquivos da pasta, em ordem, validados (padrão `NNN_nome.sql`, versão única). */
export function listMigrationFiles(dir: string = MIGRATIONS_DIR, names?: string[]): MigrationFile[] {
  return listHouseMigrationFiles(dir, names)
}

/** Cria o banco se faltar, garante `_migrations` e aplica o que falta do set `auth-api`. Devolve o que aplicou. */
export async function runMigrations(cfg: AuthDbConfig, dir: string = MIGRATIONS_DIR): Promise<string[]> {
  assertAuthDbName(cfg.database)
  return runHouseMigrations(
    { host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password },
    { database: cfg.database, sets: [{ project: MIGRATIONS_PROJECT, dir }], log: logger },
  )
}
