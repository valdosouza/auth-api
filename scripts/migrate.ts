import 'dotenv/config'
import { dbConfigFromEnv } from '../src/db/config'
import { migrationDbConfig } from '../src/db/migration-account'
import { runMigrations } from '../src/db/migrations'

/** Aplica as migrations no banco da auth-api sem subir o serviço (o boot faz o mesmo), pela conta de MIGRAÇÃO (AUTH.E2.P7.T7). */
runMigrations(migrationDbConfig(dbConfigFromEnv()))
  .then(applied => { console.log(applied.length ? `Aplicadas: ${applied.join(', ')}` : 'Nada a aplicar'); process.exit(0) })
  .catch(err => { console.error(err instanceof Error ? err.message : String(err)); process.exit(1) })
