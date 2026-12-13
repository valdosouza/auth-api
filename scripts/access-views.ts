// As views do CENTRAL pelo texto da auth-api (auth-api:AUTH.E2.P5, mudança 6; D-AU35, D-AU36). ENSAIO por padrão (mostra o SQL e confere
// o banco, sem escrever); `--vai` aplica e confere. Roda com a conta ADMINISTRATIVA:
//   npx tsx scripts/access-views.ts --stage additive --central <banco> [--definer "'conta'@'host'"] [--vai]
//   npx tsx scripts/access-views.ts --stage window --central <banco> --auth <banco> [--definer "'conta'@'host'"] [--vai]
// Credenciais: `DB_HOST`, `DB_PORT` e `AUTH_ADMIN_USER`/`AUTH_ADMIN_PASSWORD` (no dev, `AUTH_LIVE_ADMIN_USER`/`AUTH_LIVE_ADMIN_PASSWORD`).
// No `setes_central`: a additive no dev só com o "vai" do Valdo (passeio da `AUTH.E2.P7.T5`); a window só no ato da janela (`AUTH.E2.P7.T10`).
import 'dotenv/config'
import mysql from 'mysql2/promise'
import { accessViewsStatements, installAccessViews, parseAccessViewsArgs, verifyAccessViews } from '../src/ops/access-views'

async function main(): Promise<void> {
  const parsed = parseAccessViewsArgs(process.argv.slice(2))
  if ('errors' in parsed) {
    for (const e of parsed.errors) console.error(e)
    process.exit(2)
  }
  if (!parsed.apply) {
    console.log(`-- ENSAIO (nada aplicado; --vai aplica) — etapa ${parsed.stage} em ${parsed.central}`)
    for (const s of accessViewsStatements(parsed)) console.log(`${s};\n`)
  }
  const env = process.env
  const conn = await mysql.createConnection({
    host: env.DB_HOST ?? '127.0.0.1', port: Number(env.DB_PORT ?? 3306), charset: 'utf8mb4',
    user: env.AUTH_ADMIN_USER ?? env.AUTH_LIVE_ADMIN_USER, password: env.AUTH_ADMIN_PASSWORD ?? env.AUTH_LIVE_ADMIN_PASSWORD,
  })
  try {
    if (parsed.apply) console.log(`views aplicadas em ${parsed.central}: ${(await installAccessViews(conn, parsed)).join(', ')}`)
    const problems = await verifyAccessViews(conn, parsed)
    console.log(problems.length === 0 ? `conferência: as views da etapa ${parsed.stage} em dia (colunas do contrato)` : `conferência:\n  ${problems.join('\n  ')}`)
    if (parsed.apply && problems.length > 0) process.exit(1)
  } finally {
    await conn.end()
  }
}

main().catch(err => { console.error(err instanceof Error ? err.message : err); process.exit(1) })
