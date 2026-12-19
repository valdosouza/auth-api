import 'dotenv/config'
import crypto from 'crypto'
import mysql, { Connection } from 'mysql2/promise'
import { AuthDbConfig } from '../db/config'
import { runMigrations } from '../db/migrations'
import { createAuthPool } from '../db/pool'
import { isTenantSchema } from '../db/tenant-schema'
import { withAccessWrite } from '../access-write/with-access-write'
import { installTenantWriters, TENANT_WRITER_PROCEDURES } from '../ops/tenant-writers'
import { lockLicense, upsertLicense, insertMissingLicenses, setUserPrivileges } from '../tenant-write/tenant-write.repository'
import VECTOR from '../db/tenant-schema.vector.json'
import { writeCutoverFact } from '../test-setup/live-accounts'

/**
 * auth-api:AUTH.E2.P4, mudança 7 — as PROCEDURES da D-AU26 ao vivo, em DESCARTÁVEIS: o instalador põe as procedures em duas casas
 * `auth_api_adv_p4w_<tag>` (com `--allow-disposable`) e `…_prod` (sem), com a conta administrativa da suíte como DEFINER; o "cliente" é
 * `auth_api_adv_p4w_<tag>_cli` com a ESTRUTURA de `setes_setes` (`CREATE TABLE … LIKE` das duas tabelas — nenhuma linha lida de lá).
 * Prova: o vetor de nomes da mudança 3 dá o mesmo aceite e a mesma recusa (1644) que o serviço; lista forjada → 1644; sem o fato → a
 * mensagem própria, 409 no serviço; a escrita entra na transação de quem chama; `sp_license_lock` segura a linha até o COMMIT; a inserção
 * do que falta é idempotente e não revive a revogada; a concessão é a lista inteira; `ROUTINES.SQL_MODE` tem `STRICT_ALL_TABLES`.
 * A prova com a conta-dona bloqueada (`auth_api_tenant_writer@localhost`) é do `test:grants`, depois do "vai".
 */
jest.setTimeout(60_000)

const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
const host = process.env.DB_HOST ?? '127.0.0.1'
const port = Number(process.env.DB_PORT ?? 3306)
const tag = crypto.randomBytes(3).toString('hex')
const HOUSE = `auth_api_adv_p4w_${tag}`
const HOUSE_PROD = `auth_api_adv_p4w_${tag}_prod`
const CLI = `auth_api_adv_p4w_${tag}_cli`
const cfg = (database: string): AuthDbConfig => ({ host, port, user: admin.user, password: admin.password, database })

let root: Connection
const rows = async (sql: string, params: unknown[] = []) => (await root.query<any[]>(sql, params))[0]
const errOf = async (p: Promise<unknown>) => p.then(() => null, (e: any) => ({ errno: e?.errno, message: String(e?.sqlMessage ?? e?.message) }))

beforeAll(async () => {
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente no .env')
  root = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, dateStrings: true, charset: 'utf8mb4' })
  const [[me]] = await root.query<any[]>('SELECT CURRENT_USER() AS u')
  const definer = String(me.u)
  await runMigrations(cfg(HOUSE))
  await runMigrations(cfg(HOUSE_PROD))
  // DEPLOY.E1.P1: a suíte nasce estrita (test-setup/strict-server.ts); a sessão frouxa aqui faz o `it` de ROUTINES.SQL_MODE seguir
  // provando o SET do PRÓPRIO script (src/ops/tenant-writers.ts), e não o da emulação
  await root.query(`SET SESSION sql_mode = 'NO_ENGINE_SUBSTITUTION'`)
  await installTenantWriters(root, { house: HOUSE, definer, allowDisposable: true })
  await installTenantWriters(root, { house: HOUSE_PROD, definer, allowDisposable: false })
  await root.query(`CREATE DATABASE \`${CLI}\` CHARACTER SET utf8mb4`)
  for (const t of ['tb_institution_has_interface', 'tb_user_has_privilege']) {
    await root.query(`CREATE TABLE \`${CLI}\`.\`${t}\` LIKE \`setes_setes\`.\`${t}\``)   // só a ESTRUTURA
  }
})

afterAll(async () => {
  for (const db of [HOUSE, HOUSE_PROD, CLI]) {
    if (!/^auth_api_adv_p4w_[0-9a-f]{6}(_prod|_cli)?$/.test(db)) throw new Error(`recusa apagar ${db}`)
    await root.query(`DROP DATABASE IF EXISTS \`${db}\``)
  }
  await root.end()
})

describe('procedures da D-AU26 em descartáveis', () => {
  it('o vetor de nomes: o mesmo aceite e a mesma recusa (1644) do validador do serviço', async () => {
    const cases = (VECTOR as { cases: { name: string; accept: boolean; production?: boolean }[] }).cases
    expect(cases.length).toBeGreaterThan(10)
    for (const c of cases) {
      const house = c.production ? HOUSE_PROD : HOUSE
      // sem o fato, o nome ACEITO cai na conferência seguinte (o fato) e o RECUSADO para no schema — as duas são 1644, mensagens próprias
      const e = await errOf(root.query(`CALL \`${house}\`.sp_atw_assert(?, NULL)`, [c.name]))
      expect([c.name, c.production ?? false, e?.errno, e?.message])
        .toEqual([c.name, c.production ?? false, 1644, c.accept ? 'ACCESS_WRITE_CUTOVER_PENDING' : 'TENANT_SCHEMA_REFUSED'])
      expect([c.name, isTenantSchema(c.name, { production: c.production ?? false })]).toEqual([c.name, c.accept])
    }
  })

  it('sem o fato: a procedure recusa com a mensagem própria e o serviço responde 409', async () => {
    expect(await errOf(root.query(`CALL \`${HOUSE}\`.sp_license_upsert(?, 1, 5, 'S')`, [CLI])))
      .toEqual({ errno: 1644, message: 'ACCESS_WRITE_CUTOVER_PENDING' })
    // a casa com o fato gravado chama a procedure da casa SEM ele: o sinal vira 409 pelo nome
    await writeCutoverFact(HOUSE)   // o ATO, uma vez — pela conta de migração (a 004)
    const pool = createAuthPool(cfg(HOUSE))
    try {
      await expect(withAccessWrite(c => c.query(`CALL \`${HOUSE_PROD}\`.sp_license_upsert('setes_x', 1, 5, 'S')`), pool))
        .rejects.toMatchObject({ statusCode: 409, code: 'ACCESS_WRITE_CUTOVER_PENDING' })
    } finally { await pool.end() }
    expect(await rows(`SELECT * FROM \`${CLI}\`.tb_institution_has_interface`)).toEqual([])
  })

  it('lista forjada → 1644 ID_LIST_REFUSED; marca forjada → 1644', async () => {
    for (const bad of ['1,,2', ',1', '1,', '1;2', '1 2', 'a', '1\n', '-1', '0', '06,1', '1,06', '1,0', '1'.repeat(2001)]) {
      expect([bad.slice(0, 8), await errOf(root.query(`CALL \`${HOUSE}\`.sp_user_privilege_set(?, 1, 2, 5, ?)`, [CLI, bad]))])
        .toEqual([bad.slice(0, 8), { errno: 1644, message: 'ID_LIST_REFUSED' }])
    }
    expect(await errOf(root.query(`CALL \`${HOUSE}\`.sp_license_upsert(?, 1, 5, 's')`, [CLI]))).toEqual({ errno: 1644, message: 'LICENSE_MARK_REFUSED' })
    expect(await rows(`SELECT * FROM \`${CLI}\`.tb_user_has_privilege`)).toEqual([])
  })

  it('a escrita entra na transação de quem chama: ROLLBACK desfaz, COMMIT grava', async () => {
    const pool = createAuthPool(cfg(HOUSE))
    try {
      await expect(withAccessWrite(async c => { await upsertLicense(c, CLI, 1, 5, true); throw new Error('desfaz') }, pool)).rejects.toThrow('desfaz')
      expect(await rows(`SELECT * FROM \`${CLI}\`.tb_institution_has_interface`)).toEqual([])
      await withAccessWrite(c => upsertLicense(c, CLI, 1, 5, true), pool)
      expect(await rows(`SELECT tb_institution_id, tb_interface_id, active, deleted FROM \`${CLI}\`.tb_institution_has_interface`))
        .toEqual([{ tb_institution_id: 1, tb_interface_id: 5, active: 'S', deleted: 'N' }])
      await withAccessWrite(c => upsertLicense(c, CLI, 1, 5, false), pool)
      expect((await rows(`SELECT active FROM \`${CLI}\`.tb_institution_has_interface WHERE tb_interface_id = 5`))[0].active).toBe('N')
    } finally { await pool.end() }
  })

  it('sp_license_lock segura a linha até o COMMIT', async () => {
    const pool = createAuthPool(cfg(HOUSE))
    const a = await pool.getConnection()
    const b = await pool.getConnection()
    try {
      await a.beginTransaction()
      expect(await lockLicense(a, CLI, 1, 5)).toEqual({ active: 'N', deleted: 'N' })
      await b.query('SET SESSION innodb_lock_wait_timeout = 1')
      await b.beginTransaction()
      await expect(lockLicense(b, CLI, 1, 5)).rejects.toMatchObject({ errno: 1205 })
      await b.rollback()
      await a.commit()
      await b.beginTransaction()
      expect(await lockLicense(b, CLI, 1, 5)).toEqual({ active: 'N', deleted: 'N' })
      expect(await lockLicense(b, CLI, 1, 999)).toBeNull()
      await b.commit()
    } finally { a.release(); b.release(); await pool.end() }
  })

  it('a inserção do que falta é idempotente e não revive a revogada (A-TM11)', async () => {
    const pool = createAuthPool(cfg(HOUSE))
    try {
      expect(await withAccessWrite(c => insertMissingLicenses(c, CLI, 1, [5, 6, 7]), pool)).toBe(2)   // a 5 existe (revogada)
      expect(await withAccessWrite(c => insertMissingLicenses(c, CLI, 1, [5, 6, 7]), pool)).toBe(0)
      expect(await rows(`SELECT tb_interface_id AS i, active FROM \`${CLI}\`.tb_institution_has_interface ORDER BY 1`))
        .toEqual([{ i: 5, active: 'N' }, { i: 6, active: 'S' }, { i: 7, active: 'S' }])
    } finally { await pool.end() }
  })

  it('a concessão: a lista inteira é a autoridade; a vazia desliga tudo', async () => {
    const pool = createAuthPool(cfg(HOUSE))
    const grants = () => rows(`SELECT tb_privilege_id AS p, active FROM \`${CLI}\`.tb_user_has_privilege WHERE tb_user_id = 2 ORDER BY 1`)
    try {
      await withAccessWrite(c => setUserPrivileges(c, CLI, 1, 2, 5, [6, 2]), pool)
      expect(await grants()).toEqual([{ p: 2, active: 'S' }, { p: 6, active: 'S' }])
      await withAccessWrite(c => setUserPrivileges(c, CLI, 1, 2, 5, [6]), pool)
      expect(await grants()).toEqual([{ p: 2, active: 'N' }, { p: 6, active: 'S' }])
      await withAccessWrite(c => setUserPrivileges(c, CLI, 1, 2, 5, []), pool)
      expect(await grants()).toEqual([{ p: 2, active: 'N' }, { p: 6, active: 'N' }])
    } finally { await pool.end() }
  })

  it('ROUTINES: as 5 procedures, SQL SECURITY DEFINER, com STRICT_ALL_TABLES', async () => {
    const r = await rows(`SELECT ROUTINE_NAME AS n, SECURITY_TYPE AS s, SQL_MODE AS m FROM information_schema.ROUTINES
      WHERE ROUTINE_SCHEMA = ? ORDER BY 1`, [HOUSE])
    expect(r.map((x: any) => x.n)).toEqual([...TENANT_WRITER_PROCEDURES].sort())
    for (const x of r) expect([x.n, x.s, String(x.m).split(',').includes('STRICT_ALL_TABLES')]).toEqual([x.n, 'DEFINER', true])
  })
})
