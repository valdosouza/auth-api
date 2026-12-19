/**
 * auth-api:DEPLOY.E1.P1.T2 (D-IB121; PADROES_BANCO §11 regra 11 (d) e (e)) — a suíte ao vivo roda como num servidor com
 * `STRICT_ALL_TABLES` global, sem mexer no servidor do dev, que atende todos os serviços (Valdo, 2026-12-19: "Basta, sem mexer").
 *
 * Envolve `createConnection` e `createPool` do `mysql2/promise`: toda conexão nova aberta pela suíte recebe o SET da casa
 * (`STRICT_SESSION_SQL`, da `setes-db/session`) antes de qualquer comando — o servidor executa em ordem (D-NE175).
 *  - `createConnection`: o SET é aguardado antes de a conexão ser devolvida.
 *  - `createPool`: o ouvinte de `connection` é registrado aqui, antes de o pool ser devolvido; um ouvinte do próprio teste (como a
 *    sessão frouxa de propósito de `credential.live.test.ts`) roda depois e vence.
 *  - NÃO envolve as conexões criadas pela própria `setes-db` (reconhecidas pela pilha da chamada): elas já são estritas e o executor lê o
 *    modo HERDADO antes do próprio SET (D-NE175) — envolvidas, essa guarda ficaria cega na suíte.
 * Limite: processo filho da suíte (outro processo) não passa por aqui. Só testes: fora do build (`tsconfig.build.json`).
 * Ficha: projetos/auth-api/SUBJECT/DEPLOY/ficha-deploy-e1-p1-modo-estrito.md (Vault).
 */
import mysql from 'mysql2/promise'
import { STRICT_SESSION_SQL } from 'setes-db/session'

const FROM_HOUSE_LIBRARY = /node_modules[\\/]setes-db[\\/]/
const MARK = Symbol.for('auth-api.strict-server')

let wrapped = 0
/** Quantas conexões a emulação envolveu neste processo (o `it` (e) de `strict-mode.live.test.ts`). */
export function wrappedConnectionCount(): number {
  return wrapped
}

function calledFromHouseLibrary(): boolean {
  const limit = Error.stackTraceLimit
  Error.stackTraceLimit = 50
  try {
    return FROM_HOUSE_LIBRARY.test(new Error().stack ?? '')
  } finally {
    Error.stackTraceLimit = limit
  }
}

const m = mysql as any
if (!m[MARK]) {
  m[MARK] = true
  const originalCreateConnection = m.createConnection
  const originalCreatePool = m.createPool

  m.createConnection = async function (this: unknown, ...args: unknown[]) {
    const fromLibrary = calledFromHouseLibrary()
    const conn = await originalCreateConnection.apply(this, args)
    if (!fromLibrary) {
      wrapped++
      try {
        await conn.query(STRICT_SESSION_SQL)
      } catch (err) {
        conn.destroy()
        throw err
      }
    }
    return conn
  }

  m.createPool = function (this: unknown, ...args: unknown[]) {
    const fromLibrary = calledFromHouseLibrary()
    const pool = originalCreatePool.apply(this, args)
    if (!fromLibrary) {
      pool.on('connection', (core: any) => {
        wrapped++
        core.query(STRICT_SESSION_SQL, (err: unknown) => { if (err) core.destroy() })
      })
    }
    return pool
  }
}
