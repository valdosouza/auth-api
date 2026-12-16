// O ATO da credencial: setes_central → auth_api (auth-api:AUTH.E2.P2; roda de verdade só na janela da A2 — AUTH.E2.P7).
// ENSAIO por padrão (executa tudo e DESFAZ); grava só com `-- --vai --confirmo-setes-api-parado`, e NÃO no `auth_api` real: lá o ato
// que grava é o passo (e) de `scripts/window-act.ts`, com a 3004 e a 3000 paradas (D-AU59; `realActRefusal`).
// A conta de MIGRAÇÃO `auth_api_migration` (AUTH.E2.P7.T7, D-AU50 (2): a única da auth-api que lê tb_user.password; o usuário auth_api
// nunca lê — D-AU14), passada só a este processo — este script NÃO lê o .env:
//   AUTH_SOURCE_DB_HOST/PORT/USER/PASSWORD (a conta de migração; outra conta o ato recusa pelo CURRENT_USER()), AUTH_SOURCE_DB_NAME
//   (padrão setes_central), AUTH_DB_NAME (padrão auth_api).
// O relatório traz só contagens — nunca e-mail, hash, código ou HMAC.
// Uso: npm run migrate:credentials                                   (ENSAIO)
//      npm run migrate:credentials -- --vai --confirmo-setes-api-parado   (o ATO)
import mysql from 'mysql2/promise'
import { assertAuthDbName, AUTH_DB_NAME } from '../src/db/config'
import { STRICT_SESSION_SQL, assertSqlModeOfHouse, assertServerSqlModeClean } from 'setes-db/session'
import { migrateCredentials } from '../src/migration/credentials'
import { argumentErrors, npmSwallowedFlags, wantsCommit, realActRefusal } from './migrate-credentials-args'

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const errors = [...argumentErrors(args), ...npmSwallowedFlags(process.env).map(f => `${f} foi engolido pelo npm — use "npm run migrate:credentials -- ${f}"`)]
  if (errors.length) throw new Error(errors.join('; '))
  const env = process.env
  if (!env.AUTH_SOURCE_DB_USER) throw new Error('AUTH_SOURCE_DB_USER ausente — o ato roda com a conta de migração auth_api_migration, passada só a este processo')
  const targetDb = assertAuthDbName(env.AUTH_DB_NAME ?? AUTH_DB_NAME)
  const sourceDb = env.AUTH_SOURCE_DB_NAME ?? 'setes_central'
  const commit = wantsCommit(args)
  const refusal = realActRefusal(targetDb, commit)
  if (refusal) throw new Error(refusal)
  const conn = await mysql.createConnection({
    host: env.AUTH_SOURCE_DB_HOST ?? '127.0.0.1', port: Number(env.AUTH_SOURCE_DB_PORT ?? 3306),
    user: env.AUTH_SOURCE_DB_USER, password: env.AUTH_SOURCE_DB_PASSWORD ?? '', timezone: 'Z', dateStrings: true,
  })
  try {
    await conn.query(`SET time_zone = '+00:00'`)
    await conn.query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ')
    await conn.query(STRICT_SESSION_SQL)
    const [[mode]] = await conn.query<any[]>('SELECT @@SESSION.sql_mode AS m, @@GLOBAL.sql_mode AS g')
    assertSqlModeOfHouse(String(mode.m ?? ''), 'do ato da credencial')
    assertServerSqlModeClean(String(mode.g ?? ''), 'no ato da credencial')
    const report = await migrateCredentials(conn, { sourceDb, targetDb, commit })
    console.log(JSON.stringify({ ato: commit ? 'GRAVADO' : 'ENSAIO (desfeito)', origem: sourceDb, destino: targetDb, ...report }, null, 2))
  } finally {
    await conn.end()
  }
}

main().catch(err => { console.error(err instanceof Error ? err.message : String(err)); process.exit(1) })
