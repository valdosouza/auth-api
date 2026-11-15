// Origem: `setes-api/src/shared/db/deadlock-retry.ts`, `contention.ts` e o `detectLockWaitSupport` de `counters.ts`.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (AUTH.E2.P7.T4). Módulo NOVO (src/db/* existente não muda).
import type { Pool } from 'mysql2/promise'
import { HttpError, ErrorCodes } from '../http/errors'
import { logger } from '../log'

/**
 * Reexecuta uma transação inteira em ER_LOCK_DEADLOCK (1213 — o InnoDB desfaz a transação por completo; um SAVEPOINT não sobrevive).
 * Reexecutar do zero é seguro (nada foi gravado); qualquer outro erro propaga na hora.
 */
export async function withDeadlockRetry<T>(
  label: string, meta: Record<string, unknown>, attempts: number, fn: () => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (err: any) {
      if (err?.code !== 'ER_LOCK_DEADLOCK' || attempt >= attempts) throw err
      logger.warn(`Deadlock em ${label} — reexecutando a transação`, { ...meta, attempt })
      await new Promise(r => setTimeout(r, 50 * attempt))
    }
  }
}

/** 1205: outra operação segura o registro além da espera. */
export function isLockWaitTimeout(err: unknown): boolean {
  return (err as any)?.code === 'ER_LOCK_WAIT_TIMEOUT'
}

export function isDeadlock(err: unknown): boolean {
  return (err as any)?.code === 'ER_LOCK_DEADLOCK'
}

/** Contenção (1205/1213) na borda HTTP = 409 RESOURCE_BUSY, nunca 500. */
export function contentionToHttpError(err: unknown): HttpError | null {
  if (!isLockWaitTimeout(err) && !isDeadlock(err)) return null
  return new HttpError(409, 'Registro em uso por outra operação — tente novamente', undefined, ErrorCodes.RESOURCE_BUSY)
}

// `FOR UPDATE WAIT n` existe em MariaDB ≥ 10.3 (D-A23). Sem ele a trava espera o innodb_lock_wait_timeout do servidor.
let lockWaitSupported = false
export function isLockWaitSupported(): boolean { return lockWaitSupported }
/** Testes. */
export function setLockWaitSupported(v: boolean): void { lockWaitSupported = v }

/** Boot (e o script do Super): detecta o suporte a `FOR UPDATE WAIT n`. */
export async function detectLockWaitSupport(pool: Pick<Pool, 'query'>): Promise<boolean> {
  const [rows] = await pool.query<any[]>('SELECT VERSION() AS v')
  const version = String(rows[0]?.v ?? '')
  const m = /^(\d+)\.(\d+)/.exec(version)
  const supported = /mariadb/i.test(version) && !!m && (Number(m[1]) > 10 || (Number(m[1]) === 10 && Number(m[2]) >= 3))
  lockWaitSupported = supported
  if (!supported) logger.warn(`Servidor ${version || 'desconhecido'} sem FOR UPDATE WAIT n — a trava da credencial espera o innodb_lock_wait_timeout`)
  return supported
}
