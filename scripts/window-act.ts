// O ATO DA JANELA da A2 (auth-api:AUTH.E2.P7.T10; ficha `ficha-auth-e2-p7-gates-passeio-publicacao.md` §6 item 7 e a B5). O núcleo, a
// ordem dos passos (a)–(i) e as recusas estão em `src/ops/window-act.ts`. ENSAIO por padrão (confere a (a), ensaia o ato da credencial e
// DESFAZ; nada se grava); `--vai` aplica e grava o fato por último. SÓ os nomes reais (os gêmeos correm pela suíte ao vivo). Roda da
// pasta principal da auth-api, no commit da junção (a B3 põe ali a conta de migração), com a 3000 e a 3004 PARADAS (D-AU59):
//   npx tsx scripts/window-act.ts --central setes_central --auth auth_api --dump <arquivo> --retrato <arquivo> \
//     --confirmo-setes-api-parado                     (o ensaio: lista o total de pares da (g))
//   … o mesmo, com --vai --pares <o total do ensaio>    (o ato; outro total na hora → para na (g))
// TRÊS conexões, nenhuma senha de administração em arquivo do serviço (D-AU50 (3), D-AU52, escolha 17 — sem recurso às AUTH_LIVE_ADMIN_*):
//   - a ADMINISTRATIVA: `AUTH_ADMIN_USER`/`AUTH_ADMIN_PASSWORD`, passadas só a este processo;
//   - a de MIGRAÇÃO DA CASA: `SETES_MIGRATION_USER`/`SETES_MIGRATION_PASSWORD`, passadas só a este processo;
//   - a de MIGRAÇÃO da auth-api: `AUTH_DB_MIGRATION_USER`/`AUTH_DB_MIGRATION_PASSWORD`, do `.env` da auth-api (as mesmas do boot).
// Do `.env` este script lê SÓ `DB_HOST`, `DB_PORT`, `NODE_ENV` e as duas da conta de migração; se ele trouxer uma conta de administração
// (`ENV_FILE_FORBIDDEN`: a `AUTH_ADMIN_*`, a `SETES_MIGRATION_*` e a `AUTH_LIVE_ADMIN_*` da suíte), recusa. O `NODE_ENV` do processo vence o
// do arquivo (a regra do boot, `dotenv`). Antes de conectar, sonda as portas 3000 e 3004: a que responde é aviso no ensaio e recusa no
// `--vai` (D-AU59). O ensaio confere as pré-condições da (a) e mostra o que a (b)–(i) fariam; o ato da credencial roda e se desfaz.
// O relatório sai SEMPRE, também quando um passo para no meio (com os passos já feitos e o que fica) — só contagens, nomes de objeto e pares.
import fs from 'fs'
import net from 'net'
import path from 'path'
import dotenv from 'dotenv'
import mysql, { type Connection } from 'mysql2/promise'
import { STRICT_SESSION_SQL, assertSqlModeOfHouse, assertServerSqlModeClean } from 'setes-db/session'
import { parseWindowActArgs, runWindowAct, envFileProblem } from '../src/ops/window-act'

const ENV_FILE = path.resolve(__dirname, '..', '.env')
/** As portas dos serviços que o ato quer parados (D-AU59): o setes-api e a auth-api. */
const SERVICE_PORTS = [3000, 3004]

/** A porta responde no 127.0.0.1? (meio segundo; recusa ou silêncio = não) */
function listening(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const s = net.connect({ host: '127.0.0.1', port })
    const done = (v: boolean) => { s.destroy(); resolve(v) }
    s.setTimeout(500, () => done(false))
    s.once('connect', () => done(true))
    s.once('error', () => done(false))
  })
}

function need(name: string, value: string | undefined, where: string): string {
  if (!value) throw new Error(`${name} ausente — ${where}`)
  return value
}

async function main(): Promise<void> {
  const file = fs.existsSync(ENV_FILE) ? dotenv.parse(fs.readFileSync(ENV_FILE)) : {}
  const forbidden = envFileProblem(Object.keys(file))
  if (forbidden) throw new Error(forbidden)
  const production = (process.env.NODE_ENV ?? file.NODE_ENV) === 'production'
  const parsed = parseWindowActArgs(process.argv.slice(2), production)
  if ('errors' in parsed) {
    for (const e of parsed.errors) console.error(e)
    process.exit(2)
  }
  const host = file.DB_HOST ?? '127.0.0.1'
  const port = Number(file.DB_PORT ?? 3306)
  const env = process.env
  const admin = await mysql.createConnection({ host, port, dateStrings: true,
    user: need('AUTH_ADMIN_USER', env.AUTH_ADMIN_USER, 'a conta administrativa passa só a este processo (D-AU52)'),
    password: need('AUTH_ADMIN_PASSWORD', env.AUTH_ADMIN_PASSWORD, 'a conta administrativa passa só a este processo (D-AU52)') })
  const opened: Connection[] = [admin]
  try {
    const setesMigration = await mysql.createConnection({ host, port, dateStrings: true,
      user: need('SETES_MIGRATION_USER', env.SETES_MIGRATION_USER, 'a migração da casa passa só a este processo (D-AU50 (3))'),
      password: need('SETES_MIGRATION_PASSWORD', env.SETES_MIGRATION_PASSWORD, 'a migração da casa passa só a este processo (D-AU50 (3))') })
    opened.push(setesMigration)
    const authMigration = await mysql.createConnection({ host, port, timezone: 'Z', dateStrings: true,
      user: need('AUTH_DB_MIGRATION_USER', file.AUTH_DB_MIGRATION_USER, 'no .env da auth-api (a conta de migração do boot)'),
      password: need('AUTH_DB_MIGRATION_PASSWORD', file.AUTH_DB_MIGRATION_PASSWORD, 'no .env da auth-api (a conta de migração do boot)') })
    opened.push(authMigration)
    // a sessão do ato da credencial (molde `scripts/migrate-credentials.ts`)
    await authMigration.query(`SET time_zone = '+00:00'`)
    await authMigration.query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ')
    await authMigration.query(STRICT_SESSION_SQL)
    const [[mode]] = await authMigration.query<any[]>('SELECT @@SESSION.sql_mode AS m, @@GLOBAL.sql_mode AS g')
    assertSqlModeOfHouse(String(mode.m ?? ''), 'do ato da janela')
    assertServerSqlModeClean(String(mode.g ?? ''), 'no ato da janela')
    await setesMigration.query(`SET time_zone = '+00:00'`)

    const listeningPorts: number[] = []
    for (const p of SERVICE_PORTS) if (await listening(p)) listeningPorts.push(p)
    const report = await runWindowAct({ admin, setesMigration, authMigration }, { ...parsed, listeningPorts })
    const stoppedAtFact = report.problems.some(p => p.startsWith('(i)'))
    console.log(JSON.stringify({
      ato: parsed.apply
        ? (report.factWritten ? 'APLICADO — fato gravado' : stoppedAtFact ? 'PARADO NA (i) — leia o fato (ver avisos)' : 'PARADO — fato NÃO gravado')
        : 'ENSAIO (nada gravado)',
      central: parsed.central, auth: parsed.auth, producao: production,
      passos: report.steps, problemas: report.problems, avisos: report.warnings,
      paresConfigurarDerivados: { total: report.configurePairs.length, pares: report.configurePairs },
      credencial: report.credentials,
    }, null, 2))
    if (report.problems.length) process.exit(1)
  } finally {
    for (const c of opened) await c.end().catch(() => undefined)
  }
}

main().catch(err => { console.error(err instanceof Error ? err.message : String(err)); process.exit(1) })
