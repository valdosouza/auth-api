import express, { Express, RequestHandler } from 'express'
import type { Pool } from 'mysql2/promise'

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

export function createApp(ctx: AppContext): Express {
  const app = express()
  app.disable('x-powered-by')
  app.use(express.json({ limit: '16kb' }))
  const v1 = express.Router()
  v1.get('/health', healthHandler(ctx))
  app.use(API_PREFIX, v1)
  app.use((_req, res) => { res.status(404).json({ error: 'NOT_FOUND' }) })
  return app
}
