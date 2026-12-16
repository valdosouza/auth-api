import path from 'path'
import request from 'supertest'
import { assertAuthDbName, dbConfigFromEnv, portFromEnv, DEFAULT_PORT } from '../db/config'
import { assertAuthDatabase } from '../db/check'
import { listMigrationFiles, MIGRATIONS_DIR } from '../db/migrations'
import { boot, BootDeps } from '../boot'
import { createApp, API_PREFIX } from '../app'

/**
 * AUTH.E2.P1.T1 — o esqueleto: porta 3004, /v1, e o boot confere o banco `auth_api` ao subir (testes unitários, sem banco).
 */

const FILES = listMigrationFiles(MIGRATIONS_DIR)
const ENV = {
  DB_USER: 'auth_api', DB_PASSWORD: 'x', AUTH_DB_NAME: 'auth_api', AUTH_DB_MIGRATION_USER: 'auth_api_migration', AUTH_DB_MIGRATION_PASSWORD: 'y',
} as NodeJS.ProcessEnv

/** Pool falso: responde DATABASE() e `_migrations` com o que o teste mandar. */
function fakePool(opts: { db?: string | null; applied?: { version: string; name: string }[] | Error }) {
  const calls: string[] = []
  return {
    calls,
    ended: false,
    async query(sql: string) {
      calls.push(sql)
      if (/DATABASE\(\)/.test(sql)) return [[{ db: opts.db ?? null }], []]
      if (/_migrations/.test(sql)) {
        if (opts.applied instanceof Error) throw opts.applied
        return [opts.applied ?? [], []]
      }
      return [[{ ok: 1 }], []]
    },
    async end() { (this as any).ended = true },
  }
}

const allApplied = FILES.map(f => ({ version: f.version, name: f.name }))

describe('nome do banco (D-AU4, PADROES_BANCO §11.1)', () => {
  it.each(['setes_central', 'setes_x', 'SETES_X', '', 'auth', 'authapi', 'auth_api2', 'fiscal_api', 'auth_api; DROP'])('recusa %p', name => {
    expect(() => assertAuthDbName(name)).toThrow()
  })
  it('aceita auth_api e a cópia descartável auth_api_adv*', () => {
    expect(assertAuthDbName('auth_api')).toBe('auth_api')
    expect(assertAuthDbName('auth_api_adv_x1')).toBe('auth_api_adv_x1')
  })
  it('em produção só auth_api', () => {
    expect(() => assertAuthDbName('auth_api_adv_x', { production: true })).toThrow(/produção/)
    expect(() => dbConfigFromEnv({ ...ENV, NODE_ENV: 'production', AUTH_DB_NAME: 'auth_api_adv1' })).toThrow(/produção/)
  })
  it('padrão é auth_api; sem DB_USER não sobe', () => {
    expect(dbConfigFromEnv({ DB_USER: 'auth_api' }).database).toBe('auth_api')
    expect(() => dbConfigFromEnv({})).toThrow(/DB_USER/)
  })
})

describe('porta (D-AU7)', () => {
  it('padrão 3004', () => {
    expect(DEFAULT_PORT).toBe(3004)
    expect(portFromEnv({})).toBe(3004)
  })
  it('recusa porta inválida', () => {
    expect(() => portFromEnv({ PORT: 'abc' })).toThrow()
    expect(() => portFromEnv({ PORT: '70000' })).toThrow()
  })
})

describe('conferência do banco no boot (assertAuthDatabase)', () => {
  it('passa no banco certo com todas as migrations', async () => {
    const pool = fakePool({ db: 'auth_api', applied: allApplied })
    await expect(assertAuthDatabase(pool as any, 'auth_api', FILES)).resolves.toEqual({ database: 'auth_api', versions: FILES.map(f => f.version) })
  })
  it('recusa conexão em outro banco', async () => {
    await expect(assertAuthDatabase(fakePool({ db: 'setes_central', applied: allApplied }) as any, 'auth_api', FILES)).rejects.toThrow(/setes_central/)
    await expect(assertAuthDatabase(fakePool({ db: null }) as any, 'auth_api', FILES)).rejects.toThrow(/nenhum/)
  })
  it('recusa banco sem _migrations', async () => {
    const pool = fakePool({ db: 'auth_api', applied: new Error("Table 'auth_api._migrations' doesn't exist") })
    await expect(assertAuthDatabase(pool as any, 'auth_api', FILES)).rejects.toThrow(/_migrations/)
  })
  it('recusa migration faltando', async () => {
    await expect(assertAuthDatabase(fakePool({ db: 'auth_api', applied: [] }) as any, 'auth_api', FILES)).rejects.toThrow(/001_auth_api_baseline/)
  })
  it('recusa banco à frente do código e nome trocado (§11.14)', async () => {
    await expect(assertAuthDatabase(fakePool({ db: 'auth_api', applied: [...allApplied, { version: '999', name: 'x' }] }) as any, 'auth_api', FILES))
      .rejects.toThrow(/à frente/)
    await expect(assertAuthDatabase(fakePool({ db: 'auth_api', applied: [{ version: '001', name: 'outro' }] }) as any, 'auth_api', FILES))
      .rejects.toThrow(/nome trocado/)
  })
  it('recusa esperar um banco setes_*', async () => {
    await expect(assertAuthDatabase(fakePool({ db: 'setes_x' }) as any, 'setes_x', FILES)).rejects.toThrow(/setes_/)
  })
})

describe('boot (ordem e falha alta)', () => {
  function deps(pool: ReturnType<typeof fakePool>, over: Partial<BootDeps> = {}): BootDeps & { order: string[]; migrationPool: { ended: boolean } } {
    const order: string[] = []
    const migrationPool = { ended: false, async end() { order.push('migration-pool-end'); this.ended = true } }
    return {
      order,
      migrationPool,
      runMigrations: async (cfg) => { order.push(`migrations:${cfg.user}`); return [] },
      createPool: (cfg) => { order.push(`pool:${cfg.user}`); return pool as any },
      assertDbSession: async () => { order.push('session') },
      assertDatabase: async (p, db, files) => { order.push('database'); return assertAuthDatabase(p, db, files) },
      assertDomain: async () => { order.push('domain') },
      createMigrationPool: (cfg) => { order.push(`migration-pool:${cfg.user}`); return migrationPool as any },
      assertMigrationAccount: async (p, user) => { order.push(`migration-account:${user}`); expect(p).toBe(migrationPool); return `${user}@%` },
      assertCutover: async (p) => { order.push('cutover'); expect(p).toBe(migrationPool); return 'ok' },
      grantStructural: async (p) => { order.push('structural'); expect(p).toBe(pool); return 'ok' },
      ...over,
    } as BootDeps & { order: string[]; migrationPool: { ended: boolean } }
  }

  it('sobe na ordem migrations (conta de migração) → pool → sessão → banco → domínio → pool de migração → fato da janela → (fecha o de migração) → estruturais, na porta 3004', async () => {
    const pool = fakePool({ db: 'auth_api', applied: allApplied })
    const d = deps(pool)
    const out = await boot(ENV, d)
    expect(d.order).toEqual(['migrations:auth_api_migration', 'pool:auth_api', 'session', 'database', 'domain',
      'migration-pool:auth_api_migration', 'migration-account:auth_api_migration', 'cutover', 'migration-pool-end', 'structural'])
    expect(out.port).toBe(3004)
    expect(out.database).toBe('auth_api')
    expect(pool.ended).toBe(false)
  })
  it('sem a conta de migração, ou com a mesma conta do serviço, não sobe e não conecta (AUTH.E2.P7.T7, D-AU50)', async () => {
    for (const env of [
      { ...ENV, AUTH_DB_MIGRATION_USER: undefined }, { ...ENV, AUTH_DB_MIGRATION_PASSWORD: '' }, { ...ENV, AUTH_DB_MIGRATION_USER: ' ' },
    ]) {
      const d = deps(fakePool({ db: 'auth_api', applied: allApplied }))
      await expect(boot(env as NodeJS.ProcessEnv, d)).rejects.toThrow(/AUTH_DB_MIGRATION_USER\/AUTH_DB_MIGRATION_PASSWORD ausentes/)
      expect(d.order).toEqual([])
    }
    const same = deps(fakePool({ db: 'auth_api', applied: allApplied }))
    await expect(boot({ ...ENV, AUTH_DB_MIGRATION_USER: 'auth_api' }, same)).rejects.toThrow(/igual a DB_USER/)
    expect(same.order).toEqual([])
  })
  it('a conta de migração é a auth_api_migration: nem a da casa nem a administrativa (gates A8 e S12 do P7)', async () => {
    for (const user of ['setes_migration', 'setes', 'root']) {
      const d = deps(fakePool({ db: 'auth_api', applied: allApplied }))
      await expect(boot({ ...ENV, AUTH_DB_MIGRATION_USER: user }, d)).rejects.toThrow(/a conta de migração da auth-api é a auth_api_migration/)
      expect(d.order).toEqual([])
    }
  })
  it('a conta de migração que conecta como outra derruba o boot e fecha os dois pools', async () => {
    const pool = fakePool({ db: 'auth_api', applied: allApplied })
    const d = deps(pool, { assertMigrationAccount: async () => { throw new Error('a conta de migração conectou como auth_api@%') } })
    await expect(boot(ENV, d)).rejects.toThrow(/conectou como/)
    expect([pool.ended, d.migrationPool.ended]).toEqual([true, true])
  })
  it('nome errado não chega a conectar', async () => {
    const pool = fakePool({ db: 'auth_api' })
    const d = deps(pool)
    await expect(boot({ ...ENV, AUTH_DB_NAME: 'setes_central' }, d)).rejects.toThrow(/setes_/)
    expect(d.order).toEqual([])
  })
  it('banco errado derruba o boot e fecha o pool', async () => {
    const pool = fakePool({ db: 'outro_banco', applied: allApplied })
    await expect(boot(ENV, deps(pool))).rejects.toThrow(/outro_banco/)
    expect(pool.ended).toBe(true)
  })
  it('sessão fora da casa derruba o boot', async () => {
    const pool = fakePool({ db: 'auth_api', applied: allApplied })
    await expect(boot(ENV, deps(pool, { assertDbSession: async () => { throw new Error('não estrita') } }))).rejects.toThrow(/não estrita/)
    expect(pool.ended).toBe(true)
  })
  it('domínio da credencial sem guarda derruba o boot e fecha o pool (AUTH.E2.P2)', async () => {
    const pool = fakePool({ db: 'auth_api', applied: allApplied })
    await expect(boot(ENV, deps(pool, { assertDomain: async () => { throw new Error('O banco ACEITOU papel X') } }))).rejects.toThrow(/ACEITOU/)
    expect(pool.ended).toBe(true)
  })
  it('erro de banco no passo das estruturais derruba o boot e fecha o pool (AUTH.E2.P4.T4)', async () => {
    const pool = fakePool({ db: 'auth_api', applied: allApplied })
    await expect(boot(ENV, deps(pool, { grantStructural: async () => { throw new Error('TENANT_SCHEMA_REFUSED') } }))).rejects.toThrow(/TENANT/)
    expect(pool.ended).toBe(true)
  })
  it('fato da janela incompleto derruba o boot e fecha os dois pools (AUTH.E2.P4, mudança 2; AUTH.E2.P7.T7)', async () => {
    const pool = fakePool({ db: 'auth_api', applied: allApplied })
    const d = deps(pool, { assertCutover: async () => { throw new Error('Fato da janela incompleto') } })
    await expect(boot(ENV, d)).rejects.toThrow(/janela/)
    expect([pool.ended, d.migrationPool.ended]).toEqual([true, true])
  })
})

describe('app: tudo sob /v1', () => {
  it('prefixo /v1', () => expect(API_PREFIX).toBe('/v1'))
  it('GET /v1/health 200 com o banco respondendo', async () => {
    const res = await request(createApp({ pool: fakePool({ db: 'auth_api', applied: allApplied }) as any })).get('/v1/health')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ status: 'ok', db: true })
  })
  it('GET /v1/health 503 sem banco, sem detalhe do erro', async () => {
    const pool = { query: async () => { throw new Error('ECONNREFUSED 127.0.0.1:3306') } }
    const res = await request(createApp({ pool } as any)).get('/v1/health')
    expect(res.status).toBe(503)
    expect(JSON.stringify(res.body)).not.toMatch(/ECONNREFUSED/)
  })
  it('fora de /v1 não há rota', async () => {
    const res = await request(createApp({ pool: fakePool({}) as any })).get('/health')
    expect(res.status).toBe(404)
  })
  it('não anuncia o express', async () => {
    const res = await request(createApp({ pool: fakePool({}) as any })).get('/v1/health')
    expect(res.headers['x-powered-by']).toBeUndefined()
  })
})

it('a pasta de migrations resolve dentro do repositório', () => {
  expect(MIGRATIONS_DIR).toBe(path.resolve(__dirname, '..', 'migrations', 'sql'))
})
