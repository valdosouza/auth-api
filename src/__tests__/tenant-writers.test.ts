/// <reference types="jest" />
// auth-api:AUTH.E2.P4, mudança 7 — a CERCA das procedures (ficha §5): o texto de `ops/tenant-writers.sql` só escreve em
// `tb_institution_has_interface` e `tb_user_has_privilege` (todo INSERT/UPDATE montado cita uma das duas), nunca DELETE/REPLACE/TRUNCATE nem
// DDL fora do DROP/CREATE das próprias procedures; e o instalador (argumentos, marcadores, a cláusula da cópia).
import fs from 'fs'
import { TENANT_WRITERS_FILE, tenantWritersStatements, parseTenantWritersArgs, DISPOSABLE_CLAUSE, TENANT_WRITER_PROCEDURES, verifyTenantWriters } from '../ops/tenant-writers'
import { DISPOSABLE_SCHEMA_PREFIX } from '../db/tenant-schema'

const SQL = fs.readFileSync(TENANT_WRITERS_FILE, 'utf8').replace(/^--.*$/gm, '')
const OPTS = { house: 'auth_api', definer: 'auth_api_tenant_writer@localhost', allowDisposable: false }

describe('cerca das procedures', () => {
  it('todo INSERT/UPDATE montado cita uma das duas tabelas do cliente; nada de DELETE, REPLACE ou TRUNCATE', () => {
    const writes = [...SQL.matchAll(/'(?:INSERT INTO|UPDATE) `'\s*,\s*p_schema\s*,\s*'`\.`([a-z_]+)`/g)].map(m => m[1])
    expect(writes.length).toBe(5)
    expect([...new Set(writes)].sort()).toEqual(['tb_institution_has_interface', 'tb_user_has_privilege'])
    // nenhuma outra escrita: todo INSERT/UPDATE do texto é um destes, um ON DUPLICATE KEY UPDATE deles ou o FOR UPDATE da trava
    const all = (SQL.match(/\b(INSERT INTO|UPDATE)\b/g) ?? []).length
    const odku = (SQL.match(/\bON DUPLICATE KEY UPDATE\b/g) ?? []).length
    const forUpdate = (SQL.match(/\bFOR UPDATE\b/g) ?? []).length
    expect([all, odku, forUpdate]).toEqual([writes.length + odku + forUpdate, 3, 1])
    expect(SQL).not.toMatch(/\b(DELETE|REPLACE|TRUNCATE|ALTER|GRANT)\b/i)
  })

  it('cada procedure confere o schema, a lista e o fato pela MESMA peça antes de escrever', () => {
    const procs = [...SQL.matchAll(/CREATE DEFINER = __DEFINER__ PROCEDURE `__HOUSE__`\.`(\w+)`[\s\S]*?\nEND\n/g)]
    expect(procs.map(p => p[1]).sort()).toEqual([...TENANT_WRITER_PROCEDURES].sort())
    for (const [body, name] of procs) {
      if (name === 'sp_atw_assert') continue
      const check = body.indexOf('CALL `__HOUSE__`.`sp_atw_assert`(p_schema')
      expect([name, check > -1 && check < body.indexOf('PREPARE')]).toEqual([name, true])
    }
    expect(SQL).toMatch(/SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ACCESS_WRITE_CUTOVER_PENDING'/)
    expect(SQL).toMatch(/v_schema REGEXP '\[\^a-z0-9_\]'/)
    expect(SQL).not.toMatch(/REGEXP '\^/)                                            // nunca por âncora (PADROES §11 regra 16)
    for (const m of SQL.matchAll(/MESSAGE_TEXT = '([^']*)'/g)) expect(/^[ -~]{1,128}$/.test(m[1])).toBe(true)
  })

  it('o instalador troca todos os marcadores; a cópia só com --allow-disposable, pelo prefixo do validador', () => {
    const prod = tenantWritersStatements(OPTS).join('\n')
    expect(prod).not.toMatch(/__[A-Z]+__/)
    expect(prod).toContain("DEFINER = 'auth_api_tenant_writer'@'localhost'")
    expect(prod).not.toContain(DISPOSABLE_SCHEMA_PREFIX)
    const dev = tenantWritersStatements({ ...OPTS, house: 'auth_api_adv_x', allowDisposable: true }).join('\n')
    expect(dev).toContain(DISPOSABLE_CLAUSE)
    expect(DISPOSABLE_CLAUSE).toBe(`OR LEFT(v_schema, 12) = 'auth_api_adv'`)
    expect(tenantWritersStatements(OPTS)).toHaveLength(10)
  })

  it('argumentos: lista fechada', () => {
    expect(parseTenantWritersArgs(['--house', 'auth_api', '--definer', 'auth_api_tenant_writer@localhost'])).toEqual(OPTS)
    for (const bad of [
      [], ['--house', 'setes_central', '--definer', 'a@b'], ['--house', 'auth_api', '--definer', "x'@'%"],
      ['--house', 'auth_api', '--definer', 'a@b', '--vai'], ['--house', 'auth_api', '--house', 'auth_api', '--definer', 'a@b'],
    ]) expect(parseTenantWritersArgs(bad)).toHaveProperty('errors')
  })
})

describe('a conferência das procedures (o ato da janela, (c)) — com conexão falsa (gate A6 do P7)', () => {
  const D = OPTS.definer
  const conn = (rows: { name: string; definer: string; security: string }[]) => ({ query: async () => [rows] }) as any
  const all = (): { name: string; definer: string; security: string }[] => TENANT_WRITER_PROCEDURES.map(name => ({ name, definer: D, security: 'DEFINER' }))
  it('as cinco, com a conta-dona e SQL SECURITY DEFINER, passam', async () => {
    expect(await verifyTenantWriters(conn(all()), OPTS)).toEqual([])
  })
  it('a que falta, o DEFINER errado, o INVOKER e a procedure fora da lista, cada um acusado', async () => {
    const rows = all()
    rows[0] = { ...rows[0], definer: 'setes@%' }
    rows[1] = { ...rows[1], security: 'INVOKER' }
    rows.splice(2, 1)
    rows.push({ name: 'sp_intrusa', definer: D, security: 'DEFINER' })
    expect(await verifyTenantWriters(conn(rows), OPTS)).toEqual([
      `auth_api.${TENANT_WRITER_PROCEDURES[0]}: DEFINER setes@%, esperado ${D}`,
      `auth_api.${TENANT_WRITER_PROCEDURES[1]}: SQL SECURITY INVOKER, esperado DEFINER`,
      `auth_api.${TENANT_WRITER_PROCEDURES[2]}: ausente`,
      'auth_api.sp_intrusa: procedure fora da lista',
    ])
  })
})
