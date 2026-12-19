import 'dotenv/config'
import crypto from 'crypto'
import mysql, { Connection } from 'mysql2/promise'
import { AuthDbConfig } from '../db/config'
import { runMigrations } from '../db/migrations'
import { createAuthPool } from '../db/pool'

/**
 * auth-api:DEPLOY.E1.P1.T2 (D-IB121; PADROES_BANCO §11 regra 11 (d) e (e)) — a suíte ao vivo e o DDL do `auth_api` com
 * `STRICT_ALL_TABLES` ligado. O servidor do dev NÃO é estrito (o `my.ini` do XAMPP) e não muda (Valdo, 2026-12-19: "Basta, sem mexer"):
 * o modo estrito chega a cada conexão da suíte pelo `src/test-setup/strict-server.ts` (setupFiles do `jest.live.config.js`).
 * Tudo numa cópia descartável `auth_api_adv_strict_<tag>`, em transação desfeita; a cópia é apagada no fim.
 * Ficha: projetos/auth-api/SUBJECT/DEPLOY/ficha-deploy-e1-p1-modo-estrito.md (Vault), §5 e §6 mudança 1.
 */
jest.setTimeout(60_000)

const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
const host = process.env.DB_HOST ?? '127.0.0.1'
const port = Number(process.env.DB_PORT ?? 3306)
const tag = crypto.randomBytes(3).toString('hex')
const DB = `auth_api_adv_strict_${tag}`
const cfg = (database: string): AuthDbConfig => ({ host, port, user: admin.user, password: admin.password, database })

// o dado fixo da sonda: `deleted` é CHAR(1) com CHECK IN ('S','N') (002_user_credential.sql:23,35); `created_at` é NOT NULL sem DEFAULT
const PROBE_ID = 999001
const PROBE_SQL = `INSERT INTO \`${DB}\`.tb_user_credential (tb_user_id, login_email, password_hash, created_at, deleted)
  VALUES (${PROBE_ID}, 'strict-probe@example.test', '0123456789abcdef0123456789abcdef', UTC_TIMESTAMP(), 'Sim')`

/** Uma conexão CRUA, como as que os testes ao vivo abrem (`mysql.createConnection`, sem SET próprio). */
const rawConnection = () => mysql.createConnection({ host, port, user: admin.user, password: admin.password, dateStrings: true })

let root: Connection

beforeAll(async () => {
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente no .env')
  root = await rawConnection()
  await runMigrations(cfg(DB))
})

afterAll(async () => {
  if (!/^auth_api_adv_strict_[0-9a-f]{6}$/.test(DB)) throw new Error(`recusa apagar ${DB}`)
  await root.query(`DROP DATABASE IF EXISTS \`${DB}\``)
  await root.end()
})

describe('modo estrito na suíte ao vivo (D-IB121)', () => {
  it('(a) texto maior que a coluna de domínio é RECUSADO (1406) numa conexão crua da suíte, não cortado antes do CHECK', async () => {
    const c = await rawConnection()
    try {
      await c.beginTransaction()
      await expect(c.query(PROBE_SQL)).rejects.toMatchObject({ errno: 1406 })
      const [[r]] = await c.query<any[]>(`SELECT COUNT(*) AS n FROM \`${DB}\`.tb_user_credential WHERE tb_user_id = ?`, [PROBE_ID])
      expect(Number(r.n)).toBe(0)
    } finally {
      await c.rollback()
      await c.end()
    }
  })

  it('(b) a conexão crua da suíte tem STRICT_ALL_TABLES no modo da sessão', async () => {
    const c = await rawConnection()
    try {
      const [[r]] = await c.query<any[]>('SELECT @@SESSION.sql_mode AS m')
      expect(String(r.m).split(',')).toContain('STRICT_ALL_TABLES')
    } finally {
      await c.end()
    }
  })

  it('(c) a cerca morde: numa sessão posta em modo frouxo, o mesmo texto é CORTADO para S e passa no CHECK (PADROES §11.11 (d))', async () => {
    const c = await rawConnection()
    try {
      await c.query(`SET SESSION sql_mode = 'NO_ENGINE_SUBSTITUTION'`)
      await c.beginTransaction()
      await c.query(PROBE_SQL)
      const [[r]] = await c.query<any[]>(`SELECT deleted FROM \`${DB}\`.tb_user_credential WHERE tb_user_id = ?`, [PROBE_ID])
      expect(r.deleted).toBe('S')
    } finally {
      await c.rollback()
      await c.end()
    }
  })

  it('(d) os gatilhos do auth_api, criados pelo executor de migrations, guardam STRICT_ALL_TABLES', async () => {
    const [rows] = await root.query<any[]>(
      'SELECT TRIGGER_NAME AS n, SQL_MODE AS m FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? ORDER BY TRIGGER_NAME', [DB])
    expect(rows.length).toBeGreaterThan(0)
    for (const t of rows) expect([t.n, String(t.m).split(',').includes('STRICT_ALL_TABLES')]).toEqual([t.n, true])
  })

  it('(e) a emulação envolve as conexões da suíte e NÃO as da setes-db (que leem o modo herdado antes do próprio SET — D-NE175)', async () => {
    // carregado aqui, e não no topo: antes da mudança 2 o módulo não existe, e o arquivo ainda precisa compilar
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { wrappedConnectionCount } = require('../test-setup/strict-server') as { wrappedConnectionCount: () => number }
    const before = wrappedConnectionCount()
    const c = await rawConnection()
    await c.end()
    expect(wrappedConnectionCount()).toBe(before + 1)
    const pool = createAuthPool(cfg(DB))
    try {
      await pool.query('SELECT 1')
      expect(wrappedConnectionCount()).toBe(before + 1)
    } finally {
      await pool.end()
    }
  })
})
