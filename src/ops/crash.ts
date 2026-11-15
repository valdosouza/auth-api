import { randomUUID } from 'crypto'
import { logger } from '../log'

/**
 * O ALARME COM REF da auth-api (auth-api:AUTH.E2.P3). No setes-api a pane com ref vai à `setes_central.tb_crashlytics` (`newCrashRef`/
 * `recordCrash` de `setes-api/src/shared/errors/crash.repository.ts`) — tabela DO SETES-API, que a auth-api não escreve. Aqui: a ref é um
 * `randomUUID` e o registro é uma linha `logger.error` com a ref (o log do processo é a trilha). O e-mail à operação (`OPS_ALERT_EMAIL`)
 * sai onde já saía no setes-api (o alarme do login — `src/ops/login-watch.ts`).
 */
export function newCrashRef(): string {
  return randomUUID()
}

export interface CrashRecord {
  ref:        string
  code:       string
  statusCode: number
  origen:     string
  userId:     number
  message:    string
  stack?:     string
}

/** Registra a pane com ref no log. Nunca lança. */
export function recordCrash(c: CrashRecord): void {
  try {
    logger.error(`[CRASH ${c.ref}] ${c.origen}`, {
      ref: c.ref, code: c.code, statusCode: c.statusCode, userId: c.userId, message: c.message,
      ...(c.stack ? { stack: c.stack.split('\n').slice(0, 8).join('\n') } : {}),
    })
  } catch { /* o registro da pane nunca derruba quem chamou */ }
}
