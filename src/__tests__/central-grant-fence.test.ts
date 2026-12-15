import fs from 'fs'
import path from 'path'
import { CENTRAL_READS, CENTRAL_WRITES } from '../login/central-readiness'
import { CREDENTIAL_ACT_READS } from '../migration/credentials'

/**
 * Cerca do GRANT no banco central (auth-api:AUTH.E2.P3; molde D-AU12): toda tabela/coluna que o login LÊ ou ESCREVE em `setes_central` está no
 * `ops/grants.sql`, por coluna; e o GRANT nunca alcança a senha antiga (D-AU14) nem schema de cliente. Desde o AUTH.E2.P7.T7 (D-AU50) a
 * conferência é POR CONTA: a do serviço (`auth_api`) com CENTRAL_READS ∪ CENTRAL_WRITES; a de migração (`auth_api_migration`) com o que o
 * ato da credencial lê (CREDENTIAL_ACT_READS — a única que alcança a senha antiga, D-AU50 (2)); a de teste sem DDL (`auth_api_adv_exec`)
 * sem nada no central.
 */
const ROOT = path.resolve(__dirname, '..', '..')
const sql = fs.readFileSync(path.join(ROOT, 'ops', 'grants.sql'), 'utf8').replace(/--[^\n]*/g, '')
const statements = sql.split(';').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean)
const grants = statements.filter(s => /^GRANT /i.test(s))
const SERVICE = "'auth_api'@'%'"
const MIGRATION = "'auth_api_migration'@'%'"
const EXEC = "'auth_api_adv_exec'@'%'"
const to = (account: string) => (g: string) => g.endsWith(` TO ${account}`)

function grantsOn(table: string, account = SERVICE): string[] {
  return grants.filter(g => g.includes(`\`setes_central\`.\`${table}\``) && to(account)(g))
}
const centralTables = (gs: string[]) => [...new Set(gs.flatMap(g => [...g.matchAll(/`setes_central`\.`([a-z_]+)`/g)].map(m => m[1])))].sort()
function columnsIn(g: string, priv: 'SELECT' | 'INSERT' | 'UPDATE'): string[] | 'ALL' | null {
  const m = new RegExp(`${priv}\\s*\\(([^)]*)\\)`, 'i').exec(g)
  if (m) return m[1].split(',').map(c => c.replace(/`/g, '').trim())
  return new RegExp(`\\b${priv}\\b(?!\\s*\\()`, 'i').test(g) ? 'ALL' : null
}
const sorted = (a: readonly string[]) => [...a].sort()

/** auth-api:AUTH.E2.P4: a escrita central é só do REGISTRO (3 tabelas) e do VÍNCULO. */
const WRITE_TABLES = ['tb_institution_has_user', 'tb_interface', 'tb_interface_has_privilege', 'tb_privilege']

describe('GRANT da auth-api no banco central (invariante do P4)', () => {
  it.each(Object.entries(CENTRAL_READS))('lê %s: todas as colunas usadas estão no GRANT', (table, cols) => {
    const gs = grantsOn(table)
    expect(gs.length).toBeGreaterThan(0)
    const granted = gs.map(g => columnsIn(g, 'SELECT'))
    if (granted.includes('ALL')) {
      expect(table.startsWith('vw_')).toBe(true)   // só view leva SELECT inteiro
      return
    }
    const all = granted.flatMap(c => (Array.isArray(c) ? c : []))
    for (const c of cols) expect(all).toContain(c)
  })
  it.each(Object.entries(CENTRAL_WRITES))('escreve %s: INSERT e UPDATE por coluna, iguais à lista', (table, w) => {
    for (const priv of ['INSERT', 'UPDATE'] as const) {
      const got = grantsOn(table).map(g => columnsIn(g, priv)).filter(Boolean)
      const want = w[priv.toLowerCase() as 'insert' | 'update']
      if (want.length === 0) { expect([table, priv, got]).toEqual([table, priv, []]); continue }
      expect(got).toHaveLength(1)
      expect([table, priv, Array.isArray(got[0]) ? sorted(got[0] as string[]) : got[0]]).toEqual([table, priv, sorted(want)])
    }
  })
  it('a escrita central é só do registro (3 tabelas) e do vínculo', () => {
    expect(sorted(Object.keys(CENTRAL_WRITES))).toEqual(WRITE_TABLES)
    const written = grants.filter(g => /`setes_central`/.test(g) && /\b(INSERT|UPDATE)\b/i.test(g))
      .map(g => /`setes_central`\.`([a-z_]+)`/.exec(g)![1])
    expect(sorted([...new Set(written)])).toEqual(WRITE_TABLES)
  })
  it('nenhum GRANT central fora da conta de migração: ALL, DELETE, escrita em tb_user, a senha antiga ou as filhas antigas', () => {
    const central = grants.filter(g => /setes_central/.test(g) && !to(MIGRATION)(g))
    expect(central.length).toBeGreaterThan(0)
    for (const g of central) {
      expect(g).not.toMatch(/`password`|activation_key|password_set_at|password_author_role/)
      expect(g).not.toMatch(/tb_user_password_reset|tb_user_login_/)
      expect(g).not.toMatch(/\bDELETE\b|\bALL\b/)
      if (/`tb_user`/.test(g)) expect(g).not.toMatch(/\b(INSERT|UPDATE)\b/)
    }
  })
  it('`setes\_%` só nas linhas previstas, cada conta com a LINHA DE SOMBRA do setes_central (só SHOW VIEW)', () => {
    const wild = grants.filter(g => /setes\\?_%/.test(g))
    expect(wild).toEqual([
      "GRANT SELECT ON `setes\\_%`.* TO 'auth_api'@'%'",
      "GRANT SELECT, INSERT, UPDATE ON `setes\\_%`.* TO 'auth_api_tenant_writer'@'localhost'",
    ])
    for (const account of ["'auth_api'@'%'", "'auth_api_tenant_writer'@'localhost'"]) {
      const i = statements.indexOf(`GRANT SELECT, SHOW VIEW ON \`setes_central\`.* TO ${account}`)
      const j = statements.indexOf(`REVOKE SELECT ON \`setes_central\`.* FROM ${account}`)
      expect([account, i > -1, j > i]).toEqual([account, true, true])
      expect(statements.indexOf(`GRANT SELECT ON \`setes\\_%\`.* TO ${account}`) + statements.indexOf(
        `GRANT SELECT, INSERT, UPDATE ON \`setes\\_%\`.* TO ${account}`)).toBeGreaterThan(-2)
    }
  })
  it('a conta-dona: ACCOUNT LOCK, sem senha utilizável, sem DELETE; nas cópias só fora de produção', () => {
    const owner = statements.filter(s => /auth_api_tenant_writer/.test(s))
    expect(owner.some(s => /^CREATE USER IF NOT EXISTS 'auth_api_tenant_writer'@'localhost' IDENTIFIED BY PASSWORD '\*[0-9A-F]{40}' ACCOUNT LOCK$/.test(s))).toBe(true)
    expect(owner).toContain("ALTER USER 'auth_api_tenant_writer'@'localhost' ACCOUNT LOCK")
    for (const g of owner) expect(g).not.toMatch(/\bDELETE\b|\bALL\b|`auth_api`\./)
    // EXECUTE só nas cópias (o CALL interno ao `sp_atw_assert` é conferido contra o DEFINER — gates 2026-12-13); na janela, no `auth_api`
    expect(owner.filter(g => /\bEXECUTE\b/.test(g))).toEqual(["GRANT SELECT, INSERT, UPDATE, EXECUTE ON `auth\\_api\\_adv%`.* TO 'auth_api_tenant_writer'@'localhost'"])
    expect(fs.readFileSync(path.join(ROOT, 'ops', 'grants.sql'), 'utf8')).toMatch(/--\s+GRANT EXECUTE ON `auth_api`\.\* TO 'auth_api_tenant_writer'@'localhost';/)
    expect(owner.filter(s => /^GRANT/.test(s)).map(s => /ON (`[^`]+`)\.\*/.exec(s)?.[1]).sort())
      .toEqual(['`auth\\_api\\_adv%`', '`setes\\_%`', '`setes_central`'])
    const sync = statements.filter(s => /auth_api_adv_sync/.test(s) && /^GRANT/.test(s))
    expect(sync).toEqual(["GRANT SELECT, INSERT, UPDATE ON `auth\\_api\\_adv%`.* TO 'auth_api_adv_sync'@'%'"])
  })
  it('as tabelas centrais do GRANT, por conta, são exatamente as do código', () => {
    const others = grants.filter(g => !to(SERVICE)(g) && !to(MIGRATION)(g))
    expect(centralTables(grants.filter(to(SERVICE)))).toEqual([...new Set([...Object.keys(CENTRAL_READS), ...Object.keys(CENTRAL_WRITES)])].sort())
    expect(centralTables(grants.filter(to(MIGRATION)))).toEqual(Object.keys(CREDENTIAL_ACT_READS).sort())
    expect(centralTables(others)).toEqual([])
  })
})

describe('as contas do AUTH.E2.P7.T7 (D-AU50)', () => {
  it('a do serviço: no banco da casa só SELECT, INSERT, UPDATE, DELETE e EXECUTE — sem ALL, DDL nem TRIGGER (o ALL de antes só no comentário da janela)', () => {
    const house = grants.filter(g => / ON `auth_api`\.\* /.test(g) && to(SERVICE)(g))
    expect(house).toEqual(["GRANT SELECT, INSERT, UPDATE, DELETE, EXECUTE ON `auth_api`.* TO 'auth_api'@'%'"])
    expect(fs.readFileSync(path.join(ROOT, 'ops', 'grants.sql'), 'utf8')).toMatch(/--\s+REVOKE ALL PRIVILEGES ON `auth_api`\.\* FROM 'auth_api'@'%';/)
  })
  it('a de migração: ALL no banco da casa e nas cópias, e no central só o SELECT por coluna do ato da credencial, igual à CREDENTIAL_ACT_READS', () => {
    const mine = grants.filter(to(MIGRATION))
    expect(mine.filter(g => !/setes_central/.test(g))).toEqual([
      "GRANT ALL PRIVILEGES ON `auth_api`.* TO 'auth_api_migration'@'%'",
      "GRANT ALL PRIVILEGES ON `auth\\_api\\_adv%`.* TO 'auth_api_migration'@'%'",
    ])
    for (const [table, cols] of Object.entries(CREDENTIAL_ACT_READS)) {
      const gs = grantsOn(table, MIGRATION)
      expect([table, gs.length]).toEqual([table, 1])
      expect([table, gs[0]]).toEqual([table, expect.stringMatching(/^GRANT SELECT \(/)])
      expect([table, sorted(columnsIn(gs[0], 'SELECT') as string[])]).toEqual([table, sorted(cols)])
    }
    expect(mine.some(g => /setes\\?_%|`setes_central`\.\*/.test(g))).toBe(false)
  })
  it('a de teste sem DDL: só SELECT, INSERT, UPDATE e DELETE nas cópias — nada no central, no banco da casa nem nos clientes', () => {
    expect(grants.filter(to(EXEC))).toEqual(["GRANT SELECT, INSERT, UPDATE, DELETE ON `auth\\_api\\_adv%`.* TO 'auth_api_adv_exec'@'%'"])
  })
})
