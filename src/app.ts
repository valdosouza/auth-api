import express, { Express, RequestHandler } from 'express'
import type { Pool } from 'mysql2/promise'
import authRoutes from './login/auth.routes'
import privilegesRoutes from './registry/privileges'
import interfacesRoutes from './registry/interfaces'
import { authMiddleware } from './http/auth.middleware'
import { superGuard, adminGuard, delegatedSuperGuard } from './http/guards'
import usersRoutes from './users/users.routes'
import verdictRoutes from './verdict/verdict.routes'
import { institutionsRouter, institutionInterfacesRouter } from './license/routes'
import { rateLimitMiddleware } from './http/rate-limit'
import { contentionToHttpError } from './db/contention'
import { ErrorCodes, HttpError } from './http/errors'
import { logger } from './log'

export interface AppContext {
  pool: Pick<Pool, 'query'>
}

/** Prefixo da API (D-F8 / D-AU7): tudo da auth-api mora sob /v1. */
export const API_PREFIX = '/v1'

/** GET /v1/health (sem autenticação): o banco da casa responde e a `_migrations` é lida → 200; senão 503, sem detalhe. */
export function healthHandler(ctx: AppContext): RequestHandler {
  return async (_req, res) => {
    let db = false
    try { await ctx.pool.query('SELECT 1 FROM `_migrations` LIMIT 1'); db = true } catch { db = false }
    res.status(db ? 200 : 503).json({ status: db ? 'ok' : 'degraded', db })
  }
}

/**
 * CORS — o setes-app web roda em origem própria; origem configurável por `CORS_ORIGIN` (o MESMO cabeçalho do setes-api, `app.ts`: o app troca
 * só a URL na janela — sem isto o navegador recusaria a chamada à porta da auth-api).
 */
const cors: RequestHandler = (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', (process.env.CORS_ORIGIN ?? '').trim() || '*')   // produção exige o valor (readiness)
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') {
    res.sendStatus(204)
    return
  }
  next()
}

export function createApp(ctx: AppContext): Express {
  const app = express()
  app.disable('x-powered-by')
  app.use(cors)
  app.use(express.json({ limit: '16kb' }))
  const v1 = express.Router()
  v1.get('/health', healthHandler(ctx))
  // as rotas do login (auth-api:AUTH.E2.P3) — o limite por IP do setes-api (`/auth` com `rateLimitMiddleware`); o por e-mail fica na rota
  v1.use(rateLimitMiddleware, authRoutes)
  // auth-api:AUTH.E2.P4 (mudança 6): o REGISTRO (privilégios e interfaces), só do Super — as rotas do setes-api sob /v1
  v1.use('/privileges', authMiddleware, superGuard, privilegesRoutes)
  v1.use('/interfaces', authMiddleware, superGuard, interfacesRoutes)
  // mudança 8: a LICENÇA — a porta do Super (aba do Estabelecimento + estruturais do onboarding) e a porta delegada (D-PV11)
  v1.use('/institutions', authMiddleware, superGuard, institutionsRouter)
  v1.use('/institution-interfaces', authMiddleware, delegatedSuperGuard('institution-interfaces'), institutionInterfacesRouter)
  // mudança 9: o cadastro de Usuário — o vínculo, o convite e a credencial (o `admitUser`), atrás do adminGuard (D-PV5)
  v1.use('/users', authMiddleware, adminGuard, usersRoutes)
  // auth-api:AUTH.E2.P5 (D-AU3): o veredito em lote do app — qualquer perfil logado (o que ele vê é o dele)
  v1.use('/access', authMiddleware, verdictRoutes)
  app.use(API_PREFIX, v1)
  app.use((_req, res) => { res.status(404).json({ error: 'NOT_FOUND' }) })
  // Handler global de erros — origem: `setes-api/src/app.ts` (CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela, AUTH.E2.P7.T4).
  // Body inválido vindo do express.json (JSON malformado, primitivo, payload acima do limite) é erro do CLIENTE — {error, code, fields[]}.
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
      res.status(400).json({ error: 'Corpo da requisição não é um JSON válido', code: ErrorCodes.INVALID_JSON, fields: [] })
      return
    }
    if (err && err.type === 'entity.too.large') {
      res.status(413).json({ error: 'Corpo da requisição excede o limite', code: ErrorCodes.PAYLOAD_TOO_LARGE, fields: [] })
      return
    }
    // auth-api:AUTH.E2.P4: as rotas novas lançam HttpError (409 do fato da janela, 400 REQUIRED_FIELDS, 503 da declaração) — o envelope da casa
    if (err instanceof HttpError) {
      res.status(err.statusCode).json({ error: err.message, ...(err.code ? { code: err.code } : {}), ...(err.fields ? { fields: err.fields } : {}) })
      return
    }
    const busy = contentionToHttpError(err)
    if (busy) {
      res.status(busy.statusCode).json({ error: busy.message, code: busy.code })
      return
    }
    logger.error('Erro nao tratado', { message: err?.message })
    res.status(500).json({ error: 'Erro interno do servidor' })
  })
  return app
}
