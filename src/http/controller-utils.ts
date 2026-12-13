// Origem: `setes-api src/shared/http/controller-utils.ts` @ `aa94dc0`.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`).
// Diferença da cópia (auth-api:AUTH.E2.P4, mudança 6): o erro técnico não grava a `tb_crashlytics` central (a auth-api não tem GRANT
// nela): o `ref` curto vai só ao log, com a mesma resposta 500 `{ error, code: INTERNAL, ref }`.
import { Response, Request } from 'express'
import { randomBytes } from 'crypto'
import { z } from 'zod'
import { HttpError, FieldError, ErrorCodes } from './errors'
import { contentionToHttpError } from '../db/contention'
import { logger } from '../log'

/** Contrato de erro: `{ error, code?, ref?, fields?: [{ field, message }] }`. */
export function handleError(res: Response, err: unknown, ctx: string): void {
  if (err instanceof HttpError) {
    res.status(err.statusCode).json({
      error: err.message,
      ...(err.code ? { code: err.code } : {}),
      ...(err.fields ? { fields: err.fields } : {}),
    })
    return
  }
  const busy = contentionToHttpError(err)
  if (busy) {
    res.status(busy.statusCode).json({ error: busy.message, code: busy.code })
    return
  }
  const ref = randomBytes(4).toString('hex').toUpperCase()
  const institution = (res.req as Request | undefined)?.institution
  logger.error(`Erro em ${ctx} [ref ${ref}]`, {
    ref, institutionId: institution?.institutionId ?? 0, userId: institution?.userId ?? 0,
    message: err instanceof Error ? err.message : String(err),
  })
  res.status(500).json({ error: 'Erro interno', code: ErrorCodes.INTERNAL, ref })
}

/** Valida o :id da rota; responde 400 e devolve null se inválido. */
export function parseId(req: Request, res: Response, name = 'id'): number | null {
  const id = Number(req.params[name])
  if (!Number.isInteger(id) || id < 0) {
    res.status(400).json({ error: `${name} inválido`, code: ErrorCodes.INVALID_ID })
    return null
  }
  return id
}

/** Id OPCIONAL da query string: ausente/vazio = null; o que não for inteiro positivo = 400 com `fields[]`. */
export function parseOptionalQueryId(req: Request, name: string): number | null {
  const raw = req.query[name]
  if (raw === undefined || raw === '') return null
  const n = Number(raw)
  if (typeof raw !== 'string' || !/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n <= 0) {
    throw new HttpError(400, `${name} inválido`,
      [{ field: name, message: 'Informe um id (inteiro positivo)' }], ErrorCodes.INVALID_ID)
  }
  return n
}

/** Converte os issues do Zod para o formato por campo. */
export function zodToFields(error: z.ZodError): FieldError[] {
  return error.issues.map(issue => ({ field: issue.path.join('.') || '(body)', message: issue.message }))
}

/** Valida o body com o schema Zod; responde 400 `{ error, code, fields[] }` e devolve null se inválido. */
export function parseBody<S extends z.ZodTypeAny>(schema: S, req: Request, res: Response): z.infer<S> | null {
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'Validação falhou', code: ErrorCodes.VALIDATION_FAILED, fields: zodToFields(parsed.error) })
    return null
  }
  return parsed.data
}
