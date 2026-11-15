import 'dotenv/config'
import { boot } from './boot'
import { createApp } from './app'
import { logger } from './log'

async function main(): Promise<void> {
  const { pool, port, database } = await boot()
  createApp({ pool }).listen(port, () => logger.info(`auth-api ouvindo na porta ${port}`, { database }))
}

main().catch(err => {
  logger.error('Falha no boot da auth-api', { err: err instanceof Error ? err.message : String(err) })
  process.exit(1)
})
