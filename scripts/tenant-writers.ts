// O INSTALADOR das procedures da D-AU26 (auth-api:AUTH.E2.P4, mudança 7) — `ops/tenant-writers.sql` com os marcadores trocados, cada
// procedure criada com `STRICT_ALL_TABLES` ligado na sessão (fica em ROUTINES.SQL_MODE). Roda com a conta ADMINISTRATIVA:
//   npx tsx scripts/tenant-writers.ts --house <banco> --definer <conta@host> [--allow-disposable]
// Credenciais: `DB_HOST`, `DB_PORT` e a conta administrativa em `AUTH_ADMIN_USER`/`AUTH_ADMIN_PASSWORD` (no dev, as da suíte ao vivo,
// `AUTH_LIVE_ADMIN_USER`/`AUTH_LIVE_ADMIN_PASSWORD`). Neste passo só em descartáveis (`--house auth_api_adv*`, `--allow-disposable`); no
// `auth_api` real, na janela, com `--definer auth_api_tenant_writer@localhost` (o "vai").
import 'dotenv/config'
import mysql from 'mysql2/promise'
import { installTenantWriters, parseTenantWritersArgs } from '../src/ops/tenant-writers'

async function main(): Promise<void> {
  const parsed = parseTenantWritersArgs(process.argv.slice(2))
  if ('errors' in parsed) {
    for (const e of parsed.errors) console.error(e)
    process.exit(2)
  }
  const env = process.env
  const conn = await mysql.createConnection({
    host: env.DB_HOST ?? '127.0.0.1', port: Number(env.DB_PORT ?? 3306),
    user: env.AUTH_ADMIN_USER ?? env.AUTH_LIVE_ADMIN_USER, password: env.AUTH_ADMIN_PASSWORD ?? env.AUTH_LIVE_ADMIN_PASSWORD,
  })
  try {
    const names = await installTenantWriters(conn, parsed)
    console.log(`procedures instaladas em ${parsed.house} (DEFINER ${parsed.definer}${parsed.allowDisposable ? ', com a cópia auth_api_adv*' : ''}): ${names.join(', ')}`)
  } finally {
    await conn.end()
  }
}

main().catch(err => { console.error(err instanceof Error ? err.message : err); process.exit(1) })
