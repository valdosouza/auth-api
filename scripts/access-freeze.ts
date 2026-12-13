// Os GATILHOS DE LISTA POSITIVA do central (auth-api:AUTH.E2.P4, mudança 11; D-AU27, D-AU28). Molde do ato da credencial do P2: ENSAIO por
// padrão (mostra o SQL e confere o que está no banco, sem escrever); `--vai` aplica e confere. Roda com a conta ADMINISTRATIVA:
//   npx tsx scripts/access-freeze.ts --central <banco> --auth <conta> --migration <conta> [--sync <conta>] [--vai]
// Credenciais: `DB_HOST`, `DB_PORT` e `AUTH_ADMIN_USER`/`AUTH_ADMIN_PASSWORD` (no dev, `AUTH_LIVE_ADMIN_USER`/`AUTH_LIVE_ADMIN_PASSWORD`).
// Neste passo só no central FALSO da suíte; no `setes_central` só na janela (`AUTH.E2.P7`), com o "vai" — a conta do sync de produção
// nasce no `setes-sync:ENT.E8.P1`.
import 'dotenv/config'
import mysql from 'mysql2/promise'
import { accessFreezeStatements, installAccessFreeze, parseAccessFreezeArgs, verifyAccessFreeze } from '../src/ops/access-freeze'

async function main(): Promise<void> {
  const parsed = parseAccessFreezeArgs(process.argv.slice(2))
  if ('errors' in parsed) {
    for (const e of parsed.errors) console.error(e)
    process.exit(2)
  }
  if (!parsed.apply) {
    console.log(`-- ENSAIO (nada aplicado; --vai aplica) em ${parsed.central}`)
    for (const s of accessFreezeStatements(parsed)) console.log(`${s};\n`)
  }
  const env = process.env
  const conn = await mysql.createConnection({
    host: env.DB_HOST ?? '127.0.0.1', port: Number(env.DB_PORT ?? 3306),
    user: env.AUTH_ADMIN_USER ?? env.AUTH_LIVE_ADMIN_USER, password: env.AUTH_ADMIN_PASSWORD ?? env.AUTH_LIVE_ADMIN_PASSWORD,
  })
  try {
    if (parsed.apply) {
      const names = await installAccessFreeze(conn, parsed)
      console.log(`gatilhos aplicados em ${parsed.central}: ${names.length}`)
    }
    const problems = await verifyAccessFreeze(conn, parsed)
    console.log(problems.length === 0 ? 'conferência: os 12 gatilhos em dia (nome e corpo)' : `conferência:\n  ${problems.join('\n  ')}`)
    if (parsed.apply && problems.length > 0) process.exit(1)
  } finally {
    await conn.end()
  }
}

main().catch(err => { console.error(err instanceof Error ? err.message : err); process.exit(1) })
