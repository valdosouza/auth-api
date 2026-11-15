import mysql, { Pool, PoolOptions } from 'mysql2/promise'
import { logger } from '../log'
import { AuthDbConfig, assertAuthDbName } from './config'
import {
  STRICT_SESSION_SQL, REQUIRED_SQL_MODE, assertSqlModeOfHouse, assertServerSqlModeClean, forbiddenSqlModesIn,
} from './sql-mode'

/**
 * Pool da auth-api. Invariantes da casa (PADROES_BANCO §9/§10/§11.11), fixados POR CONEXÃO e conferidos no boot:
 * REPEATABLE READ, sessão em UTC, sessão ESTRITA sem modo proibido. A conexão que não recebe um invariante é DESTRUÍDA.
 * O banco default é o `auth_api` — a auth-api não escreve em nenhum outro banco neste passo (ops/grants.sql).
 *
 * CÓPIA GÊMEA (parecer do guardião, 2026-11-15): o núcleo `fiscal-api/src/db/` tem a mesma peça. Até virar biblioteca comum
 * (candidata `setes-db`, Futuro da árvore da auth-api), toda mudança aqui muda lá no MESMO passo, e vice-versa.
 */
export function createAuthPool(cfg: AuthDbConfig): Pool {
  assertAuthDbName(cfg.database)
  const options: PoolOptions = {
    host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, database: cfg.database,
    waitForConnections: true,
    connectionLimit: cfg.connectionLimit ?? 10,
    queueLimit: 100,
    timezone: 'Z',
  }
  const pool = mysql.createPool(options)
  pool.on('connection', conn => {
    const raw = conn as unknown as { query: (sql: string, cb: (err: unknown, rows?: any) => void) => void; destroy?: () => void }
    let dead = false
    const onFail = (what: string) => (err: unknown) => {
      if (dead) return
      dead = true
      logger.error(`Conexão nova sem ${what} — invariante da casa violado; conexão DESTRUÍDA`, { err: err instanceof Error ? err.message : String(err) })
      try { raw.destroy?.() } catch { /* já caiu */ }
    }
    // o servidor executa em ordem: lê o herdado ANTES do SET; o SET retira o proibido e soma o estrito; confere o final (D-NE175)
    raw.query('SELECT @@SESSION.sql_mode AS m', (err, rows) => {
      if (err) return onFail('a leitura do sql_mode herdado')(err)
      const bad = forbiddenSqlModesIn(String(rows?.[0]?.m ?? ''))
      if (bad.length) onFail(`o modo herdado limpo (veio ${bad.join(' e ')})`)(new Error(String(rows?.[0]?.m ?? '')))
    })
    raw.query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ', err => { if (err) onFail('REPEATABLE READ')(err) })
    raw.query(`SET time_zone = '+00:00'`, err => { if (err) onFail("time_zone '+00:00'")(err) })
    raw.query(STRICT_SESSION_SQL, err => { if (err) onFail(REQUIRED_SQL_MODE)(err) })
    raw.query('SELECT @@SESSION.sql_mode AS m', (err, rows) => {
      if (err) return onFail('a leitura do sql_mode')(err)
      try { assertSqlModeOfHouse(String(rows?.[0]?.m ?? ''), 'da conexão nova do pool') } catch (e) { onFail('o modo da casa')(e) }
    })
  })
  return pool
}

/** Boot: REPEATABLE READ, UTC, sessão estrita sem proibido e servidor limpo — falha alto. */
export async function assertDbSessionInvariants(pool: Pick<Pool, 'query'>): Promise<{ isolation: string; timeZone: string; sqlMode: string }> {
  const [iso] = await pool.query<any[]>(`SHOW VARIABLES WHERE Variable_name IN ('tx_isolation', 'transaction_isolation')`)
  const isolation = String(iso[0]?.Value ?? '')
  if (isolation !== 'REPEATABLE-READ') throw new Error(`Isolamento da conexão é ${isolation || 'desconhecido'} — a casa exige REPEATABLE-READ`)
  const [tz] = await pool.query<any[]>(`SELECT @@session.time_zone AS tz`)
  const timeZone = String(tz[0]?.tz ?? '')
  if (timeZone !== '+00:00') throw new Error(`Fuso da sessão é ${timeZone || 'desconhecido'} — a casa exige '+00:00'`)
  const [mode] = await pool.query<any[]>(`SELECT @@SESSION.sql_mode AS m, @@GLOBAL.sql_mode AS g`)
  const sqlMode = String(mode[0]?.m ?? '')
  assertSqlModeOfHouse(sqlMode, 'do pool')
  assertServerSqlModeClean(String(mode[0]?.g ?? ''), 'no boot do pool')
  return { isolation, timeZone, sqlMode }
}
