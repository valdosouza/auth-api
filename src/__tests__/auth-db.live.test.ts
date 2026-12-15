import 'dotenv/config'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import mysql, { Connection } from 'mysql2/promise'
import request from 'supertest'
import { AuthDbConfig } from '../db/config'
import { runMigrations, MIGRATIONS_DIR } from '../db/migrations'
import { createAuthPool } from '../db/pool'
import { boot } from '../boot'
import { createApp } from '../app'
import { migrationEnv } from '../test-setup/live-accounts'

/**
 * AUTH.E2.P1.T2 — suíte AO VIVO em banco DESCARTÁVEL (`auth_api_adv_p1_*`, criado e apagado aqui): o banco `auth_api` nasce pelo
 * executor, sem FK para fora, na colação da casa, com a sessão estrita, e o boot o confere. Nenhum outro banco é tocado.
 * Roda com `npm run test:live` (exige AUTH_LIVE_ADMIN_USER/PASSWORD no .env do dev).
 */
// AUTH.E2.P7.T7: a 004 refaz os 15 gatilhos (30 DDL) — cada banco novo leva segundos a mais; com a máquina cheia, mais que os 5 s do jest
jest.setTimeout(60_000)

const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
const host = process.env.DB_HOST ?? '127.0.0.1'
const port = Number(process.env.DB_PORT ?? 3306)
const tag = crypto.randomBytes(3).toString('hex')
const DB_A = `auth_api_adv_p1_${tag}_a`
const DB_B = `auth_api_adv_p1_${tag}_b`
const DB_C = `auth_api_adv_p1_${tag}_c`

const cfg = (database: string): AuthDbConfig => ({ host, port, user: admin.user, password: admin.password, database })
const ALL = ['auth-api/001_auth_api_baseline', 'auth-api/002_user_credential', 'auth-api/003_access_write_cutover', 'auth-api/004_migration_account_triggers',
  'auth-api/005_credential_act_child_copy']
let root: Connection

beforeAll(async () => {
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente no .env — a suíte ao vivo precisa do usuário administrativo do dev')
  root = await mysql.createConnection({ host, port, user: admin.user, password: admin.password })
})

afterAll(async () => {
  for (const db of [DB_A, DB_B, DB_C]) {
    if (!/^auth_api_adv_p1_[0-9a-f]{6}_[abc]$/.test(db)) throw new Error(`recusa apagar ${db}`)
    await root.query(`DROP DATABASE IF EXISTS \`${db}\``)
  }
  await root.end()
})

describe('banco auth_api (descartável) — criação e migrations', () => {
  it('o executor cria o banco e aplica a 001', async () => {
    const [before] = await root.query<any[]>('SHOW DATABASES LIKE ?', [DB_A])
    expect(before).toHaveLength(0)
    expect(await runMigrations(cfg(DB_A))).toEqual(ALL)
    const [rows] = await root.query<any[]>(`SELECT project, version, name FROM \`${DB_A}\`.\`_migrations\` ORDER BY version`)
    expect(rows).toEqual([
      { project: 'auth-api', version: '001', name: 'auth_api_baseline' },
      { project: 'auth-api', version: '002', name: 'user_credential' },
      { project: 'auth-api', version: '003', name: 'access_write_cutover' },
      { project: 'auth-api', version: '004', name: 'migration_account_triggers' },
      { project: 'auth-api', version: '005', name: 'credential_act_child_copy' },
    ])
  })

  it('a 2ª subida não reaplica nada', async () => {
    expect(await runMigrations(cfg(DB_A))).toEqual([])
  })

  it('duas instâncias subindo juntas aplicam uma vez só (trava nomeada)', async () => {
    const [x, y] = await Promise.all([runMigrations(cfg(DB_B)), runMigrations(cfg(DB_B))])
    expect([...x, ...y]).toEqual(ALL)
    const [rows] = await root.query<any[]>(`SELECT COUNT(*) AS n FROM \`${DB_B}\`.\`_migrations\``)
    expect(Number(rows[0].n)).toBe(ALL.length)
  })

  it('banco na colação da casa (utf8mb4_unicode_ci)', async () => {
    const [rows] = await root.query<any[]>(
      'SELECT DEFAULT_CHARACTER_SET_NAME AS cs, DEFAULT_COLLATION_NAME AS co FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [DB_A])
    expect(rows[0]).toEqual({ cs: 'utf8mb4', co: 'utf8mb4_unicode_ci' })
  })

  it('nenhuma FK para outro banco e nenhum objeto setes_* (PADROES_BANCO §11.1)', async () => {
    const [fk] = await root.query<any[]>(
      `SELECT COUNT(*) AS n FROM information_schema.KEY_COLUMN_USAGE
        WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_SCHEMA IS NOT NULL AND REFERENCED_TABLE_SCHEMA <> TABLE_SCHEMA`, [DB_A])
    expect(Number(fk[0].n)).toBe(0)
    const [rc] = await root.query<any[]>(
      `SELECT COUNT(*) AS n FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ? AND UNIQUE_CONSTRAINT_SCHEMA <> CONSTRAINT_SCHEMA`, [DB_A])
    expect(Number(rc[0].n)).toBe(0)
    const [obj] = await root.query<any[]>(`SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME LIKE 'setes\\_%'`, [DB_A])
    expect(Number(obj[0].n)).toBe(0)
  })

  it('migration que mexe no sql_mode é recusada e não registrada (D-NE173)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-api-mig-'))
    try {
      fs.copyFileSync(path.join(MIGRATIONS_DIR, '001_auth_api_baseline.sql'), path.join(dir, '001_auth_api_baseline.sql'))
      fs.writeFileSync(path.join(dir, '002_bad_mode.sql'), "SET SESSION sql_mode = 'NO_ENGINE_SUBSTITUTION';\n")
      await expect(runMigrations(cfg(DB_C), dir)).rejects.toThrow(/STRICT_ALL_TABLES/)
      const [rows] = await root.query<any[]>(`SELECT version FROM \`${DB_C}\`.\`_migrations\` ORDER BY version`)
      expect(rows.map(r => r.version)).toEqual(['001'])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('sessão do pool (PADROES_BANCO §11.11 (e))', () => {
  it('texto maior que a coluna é RECUSADO (1406), não cortado', async () => {
    const pool = createAuthPool(cfg(DB_A))
    try {
      await pool.query('CREATE TEMPORARY TABLE probe_len (v VARCHAR(5) NOT NULL)')
      await expect(pool.query(`INSERT INTO probe_len (v) VALUES ('abcdef')`)).rejects.toMatchObject({ errno: 1406 })
    } finally {
      await pool.end()
    }
  })
})

describe('boot real contra o descartável', () => {
  const env = (database: string) => ({
    DB_HOST: host, DB_PORT: String(port), DB_USER: admin.user, DB_PASSWORD: admin.password, AUTH_DB_NAME: database, ...migrationEnv(),
  }) as NodeJS.ProcessEnv

  it('sobe, confere o banco e responde /v1/health 200', async () => {
    const { pool, port: p, database } = await boot(env(DB_A))
    try {
      expect(p).toBe(3004)
      expect(database).toBe(DB_A)
      const res = await request(createApp({ pool })).get('/v1/health')
      expect(res.status).toBe(200)
    } finally {
      await pool.end()
    }
  })

  it('banco à frente do código (versão desconhecida em _migrations) não sobe', async () => {
    await root.query(`INSERT INTO \`${DB_A}\`.\`_migrations\` (project, version, name) VALUES ('auth-api', '999', 'futura')`)
    try {
      await expect(boot(env(DB_A))).rejects.toThrow(/à frente/)
    } finally {
      await root.query(`DELETE FROM \`${DB_A}\`.\`_migrations\` WHERE project = 'auth-api' AND version = '999'`)
    }
  })

  it('nome de banco setes_* não chega a conectar', async () => {
    await expect(boot(env('setes_central'))).rejects.toThrow(/setes_/)
  })
})
