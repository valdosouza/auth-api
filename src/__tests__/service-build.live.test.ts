/// <reference types="jest" />
// auth-api:AUTH.E2.P7.T9 (D-AU49), mudança 2 da ficha (`projetos/auth-api/SUBJECT/AUTH/ficha-auth-e2-p7-gates-passeio-publicacao.md` §6):
// o SERVIÇO sobe do BUILD, sem `src`. `npm run build`; numa pasta temporária só com `dist`, `data`, `contract`, `package.json` e uma junção
// para o `node_modules`, `node dist/server.js` com PORT livre, num banco descartável `auth_api_adv_p7_build_<tag>`, com a conta
// administrativa da suíte e o central do dev (só lido pelas conferências do login), par RSA e segredo gerados aqui: aplica as migrations
// do `dist` e responde `GET /v1/health` 200. O teste para o processo e apaga o banco e a pasta.
import 'dotenv/config'
import crypto from 'crypto'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import { execFileSync, spawn, type ChildProcess } from 'child_process'
import mysql from 'mysql2/promise'
import { migrationEnv } from '../test-setup/live-accounts'

jest.setTimeout(300_000)

const ROOT = path.resolve(__dirname, '..', '..')
const SRC_SQL = path.join(ROOT, 'src', 'migrations', 'sql')
const DIST_SQL = path.join(ROOT, 'dist', 'migrations', 'sql')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-api-build-test-'))
const app = path.join(tmp, 'app')
const DB = `auth_api_adv_p7_build_${crypto.randomBytes(3).toString('hex')}`
const host = process.env.DB_HOST ?? '127.0.0.1'
const dbPort = Number(process.env.DB_PORT ?? 3306)
const admin = { user: process.env.AUTH_LIVE_ADMIN_USER, password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
// no Windows o `npm` é um .cmd: só abre com `shell` (os argumentos daqui não têm espaço nem símbolo do shell)
const npm = (...a: string[]) =>
  execFileSync('npm', a, { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'pipe'] })
const sqlFiles = (dir: string) => fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()

let child: ChildProcess | undefined
let output = ''

async function freePort(): Promise<number> {
  const srv = net.createServer()
  await new Promise<void>(resolve => srv.listen(0, '127.0.0.1', resolve))
  const port = (srv.address() as net.AddressInfo).port
  await new Promise<void>(resolve => srv.close(() => resolve()))
  return port
}

async function health(port: number): Promise<{ status: number; body: any }> {
  const res = await fetch(`http://127.0.0.1:${port}/v1/health`)
  return { status: res.status, body: await res.json().catch(() => null) }
}

beforeAll(() => {
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente no .env')
  if (!/^auth_api_adv_p7_build_[0-9a-f]{6}$/.test(DB)) throw new Error(`nome de banco fora do padrão: ${DB}`)
  npm('run', 'build')
  fs.mkdirSync(app)
  for (const d of ['dist', 'data', 'contract']) fs.cpSync(path.join(ROOT, d), path.join(app, d), { recursive: true })
  fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(app, 'package.json'))
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(app, 'node_modules'), 'junction')
})

afterAll(async () => {
  if (child && child.exitCode === null) {
    const exited = new Promise(resolve => child!.once('exit', resolve))
    child.kill()
    await exited
  }
  if (admin.user) {
    const root = await mysql.createConnection({ host, port: dbPort, user: admin.user, password: admin.password })
    try {
      await root.query(`DROP DATABASE IF EXISTS \`${DB}\``)
    } finally {
      await root.end()
    }
  }
  // a junção sai ANTES da pasta: o rm recursivo nunca desce no node_modules do repositório
  const link = path.join(app, 'node_modules')
  if (fs.existsSync(link)) fs.unlinkSync(link)
  fs.rmSync(tmp, { recursive: true, force: true })
})

it('o build leva as migrations para o dist, byte a byte', () => {
  if (!fs.existsSync(DIST_SQL)) throw new Error(`o build não levou as migrations: falta ${DIST_SQL}`)
  expect(sqlFiles(DIST_SQL)).toEqual(sqlFiles(SRC_SQL))
  for (const f of sqlFiles(SRC_SQL)) {
    expect([f, fs.readFileSync(path.join(DIST_SQL, f)).equals(fs.readFileSync(path.join(SRC_SQL, f)))]).toEqual([f, true])
  }
})

it('o serviço sobe de uma cópia sem src, aplica as migrations do dist e responde /v1/health 200', async () => {
  expect(fs.existsSync(path.join(app, 'src'))).toBe(false)
  const keyPath = path.join(tmp, 'jwt.private.pem')
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  })
  fs.writeFileSync(keyPath, privateKey)
  const port = await freePort()
  // o ambiente da suíte, sem o que apontaria para fora da cópia: a lista de senhas comuns vem do `data/` dela (src/credential/password-policy.ts:121-122)
  const { COMMON_PASSWORDS_FILE: _common, ...base } = process.env
  child = spawn(process.execPath, [path.join('dist', 'server.js')], {
    cwd: app,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...base,
      NODE_ENV: 'development',
      PORT: String(port),
      DB_HOST: host,
      DB_PORT: String(dbPort),
      DB_USER: admin.user,
      DB_PASSWORD: admin.password,
      // a conta de migração aplica as migrations e roda a sonda do fato (AUTH.E2.P7.T7) — sem ela o boot não sobe
      ...migrationEnv(),
      AUTH_DB_NAME: DB,
      AUTH_CENTRAL_DB: 'setes_central',
      AUTH_JWT_PRIVATE_KEY_PATH: keyPath,
      AUTH_JWT_KID: 'p7-build-test',
      AUTH_JWT_PUBLIC_KEYS: '',
      AUTH_RESET_CODE_SECRET: crypto.randomBytes(32).toString('base64'),
    },
  })
  child.stdout!.on('data', d => { output += String(d) })
  child.stderr!.on('data', d => { output += String(d) })

  let last: { status: number; body: any } | null = null
  const until = Date.now() + 120_000
  while (Date.now() < until && child.exitCode === null) {
    try {
      last = await health(port)
      if (last.status === 200) break
    } catch { /* ainda subindo */ }
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  if (last?.status !== 200) throw new Error(`o serviço não subiu do build (saída ${child.exitCode}):\n${output.slice(-4000)}`)
  expect(last.body).toMatchObject({ status: 'ok', db: true })

  const root = await mysql.createConnection({ host, port: dbPort, user: admin.user, password: admin.password })
  try {
    const [rows] = await root.query<any[]>(`SELECT version, name FROM \`${DB}\`.\`_migrations\` WHERE project = 'auth-api' ORDER BY version`)
    expect(rows.map(r => `${r.version}_${r.name}.sql`)).toEqual(sqlFiles(SRC_SQL))
  } finally {
    await root.end()
  }
})
