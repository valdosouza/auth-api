import type { Pool, PoolConnection } from 'mysql2/promise'
import defaultPool from '../db/connection'
import { HttpError, ErrorCodes } from '../http/errors'

/**
 * A ÚNICA entrada dos escritores de acesso da auth-api (auth-api:AUTH.E2.P4, mudança 2; PADROES_BANCO §11 regra 10; parecer do guardião,
 * `prompts/prompt_frente_auth_api.md` §7.16). Enquanto o setes-api ainda grava o acesso, a auth-api NÃO grava: quem escreve é o FATO DA
 * JANELA no banco da casa (`tb_access_write_cutover`, linha `id = 1`, migration 003), nunca configuração por processo.
 *
 * `withAccessWrite(fn)`: abre a transação, lê o fato como 1º comando TRAVANDO (`LOCK IN SHARE MODE` — PADROES §9 regra 2: quem só lê o
 * fato lê travando; o ato da janela, que o grava, espera esta transação acabar); sem a linha ou com NULL → 409
 * `ACCESS_WRITE_CUTOVER_PENDING` e `fn` NÃO roda (nada gravado). Com o fato, roda `fn` na MESMA conexão e faz o COMMIT; qualquer erro
 * desfaz tudo. A procedure da D-AU26 que recusa por falta do fato (mensagem própria) também vira 409, não 500.
 *
 * `readAccessWriteCutover(conn)`: a MESMA leitura travante para quem já tem a transação aberta — o aceite do convite no login (D-AU31).
 *
 * Cerca (`src/__tests__/central-sql-fence.test.ts`): todo SQL que grava tabela de `CENTRAL_WRITES`, faz `CALL sp_*` ou grava
 * `tb_user_credential` pelas rotas novas passa por um dos dois; nenhum código do serviço grava `tb_access_write_cutover`.
 */
export const CUTOVER_TABLE = 'tb_access_write_cutover'
export const ACCESS_WRITE_CUTOVER_PENDING = 'ACCESS_WRITE_CUTOVER_PENDING'

export const CUTOVER_READ_SQL = 'SELECT `cutover_at` FROM `tb_access_write_cutover` WHERE `id` = 1 LOCK IN SHARE MODE'

export function cutoverPendingError(): HttpError {
  return new HttpError(409, 'A escrita de acesso ainda é do setes-api — a janela da A2 não foi aberta', undefined,
    ErrorCodes.ACCESS_WRITE_CUTOVER_PENDING)
}

/** O fato da janela, lido travando pela conexão da transação aberta: o instante do ato, ou null (sem a linha ou NULL). */
export async function readAccessWriteCutover(conn: Pick<PoolConnection, 'query'>): Promise<Date | null> {
  const [rows] = await conn.query<any[]>(CUTOVER_READ_SQL)
  const at = (rows as any[])[0]?.cutover_at
  return at === undefined || at === null ? null : (at instanceof Date ? at : new Date(String(at)))
}

/** A procedure da D-AU26 recusou por falta do fato (SIGNAL com a mensagem própria — errno 1644). */
export function isCutoverPendingSignal(err: unknown): boolean {
  const e = err as { errno?: unknown; sqlMessage?: unknown; message?: unknown }
  return e?.errno === 1644 && String(e?.sqlMessage ?? e?.message ?? '').includes(ACCESS_WRITE_CUTOVER_PENDING)
}

/** Escreve o acesso dentro da transação cercada pelo fato da janela. */
export async function withAccessWrite<T>(
  fn: (conn: PoolConnection) => Promise<T>,
  pool: Pick<Pool, 'getConnection'> = defaultPool,
): Promise<T> {
  const conn = await pool.getConnection()
  try {
    await conn.beginTransaction()
    try {
      const at = await readAccessWriteCutover(conn)
      if (at === null) throw cutoverPendingError()
      const out = await fn(conn)
      await conn.commit()
      return out
    } catch (err) {
      await conn.rollback().catch(() => undefined)
      if (isCutoverPendingSignal(err)) throw cutoverPendingError()
      throw err
    }
  } finally {
    conn.release()
  }
}
