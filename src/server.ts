import 'dotenv/config'
import { boot } from './boot'
import { createApp } from './app'
import { setPool } from './db/connection'
import { assertLoginReady } from './login/readiness'
import { logger } from './log'

async function main(): Promise<void> {
  const { pool, port, database } = await boot()
  try {
    // auth-api:AUTH.E2.P3 — as conferências do login (chaves, segredo do HMAC, senhas comuns, central, SMTP/ops em produção)
    await assertLoginReady(pool)
  } catch (err) {
    await pool.end().catch(() => undefined)
    throw err
  }
  setPool(pool)   // as peças do login usam o MESMO pool do boot (src/db/connection)
  createApp({ pool }).listen(port, () => logger.info(`auth-api ouvindo na porta ${port}`, { database }))
}

main().catch(err => {
  logger.error('Falha no boot da auth-api', { err: err instanceof Error ? err.message : String(err) })
  process.exit(1)
})
