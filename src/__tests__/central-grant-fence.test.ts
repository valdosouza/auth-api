import fs from 'fs'
import path from 'path'
import { CENTRAL_READS, CENTRAL_WRITES } from '../login/central-readiness'

/**
 * Cerca do GRANT no banco central (auth-api:AUTH.E2.P3; molde D-AU12): toda tabela/coluna que o login LÊ ou ESCREVE em `setes_central` está no
 * `ops/grants.sql`, por coluna; e o GRANT nunca alcança a senha antiga (D-AU14) nem schema de cliente.
 */
const ROOT = path.resolve(__dirname, '..', '..')
const sql = fs.readFileSync(path.join(ROOT, 'ops', 'grants.sql'), 'utf8').replace(/--[^\n]*/g, '')
const grants = sql.split(';').map(s => s.replace(/\s+/g, ' ').trim()).filter(s => /^GRANT /i.test(s))

function grantsOn(table: string): string[] {
  return grants.filter(g => g.includes(`\`setes_central\`.\`${table}\``))
}
function columnsIn(g: string, priv: 'SELECT' | 'UPDATE'): string[] | 'ALL' | null {
  const m = new RegExp(`${priv}\\s*\\(([^)]*)\\)`, 'i').exec(g)
  if (m) return m[1].split(',').map(c => c.replace(/`/g, '').trim())
  return new RegExp(`\\b${priv}\\b(?!\\s*\\()`, 'i').test(g) ? 'ALL' : null
}

describe('GRANT da auth-api no banco central', () => {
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
  it.each(Object.entries(CENTRAL_WRITES))('escreve %s: só as colunas do aceite', (table, cols) => {
    const ups = grantsOn(table).map(g => columnsIn(g, 'UPDATE')).filter(Boolean)
    expect(ups).toHaveLength(1)
    expect(Array.isArray(ups[0]) ? [...(ups[0] as string[])].sort() : ups[0]).toEqual([...cols].sort())
  })
  it('nenhum GRANT central cita a senha antiga, as filhas antigas, INSERT/DELETE ou curinga de cliente', () => {
    const central = grants.filter(g => /setes/.test(g))
    for (const g of central) {
      expect(g).not.toMatch(/`password`|activation_key|password_set_at|password_author_role/)
      expect(g).not.toMatch(/tb_user_password_reset|tb_user_login_/)
      expect(g).not.toMatch(/\bINSERT\b|\bDELETE\b|\bALL\b/)
      expect(g).not.toMatch(/setes\\?_%/)
    }
  })
  it('as tabelas centrais do GRANT são exatamente as do código', () => {
    const inGrant = new Set(grants.flatMap(g => [...g.matchAll(/`setes_central`\.`([a-z_]+)`/g)].map(m => m[1])))
    expect([...inGrant].sort()).toEqual([...new Set([...Object.keys(CENTRAL_READS), ...Object.keys(CENTRAL_WRITES)])].sort())
  })
})
