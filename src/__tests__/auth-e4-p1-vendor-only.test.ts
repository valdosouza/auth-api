// auth-api:AUTH.E4.P1 (PM-33, SETES-APP#40): a marca "tela só da Setes" — `setes_central.tb_interface.vendor_only` 'S'/'N', NOT NULL sem
// DEFAULT, criada só pelo script central 89 do setes-api:MENU.E3.P6 (Vault/projetos/setes-api/SUBJECT/MENU/parecer-menu-e3-p6-marca-tela-da-setes.md
// §9). Ficha: Vault/projetos/auth-api/SUBJECT/AUTH/ficha-auth-e4-p1-marca-vendor-only.md.
import { CENTRAL_READS, CENTRAL_WRITES, assertCentralReadable } from '../login/central-readiness'
import { serviceAccountGrants } from '../ops/window-act'
import { isSellableInterface, listInterfacesWithGrant } from '../license/license'
import fs from 'fs'
import path from 'path'

describe('T3 — a lista do central, o GRANT gerado e o boot conhecem a marca', () => {
  it('a auth-api lê, cria e altera vendor_only na tb_interface', () => {
    expect(CENTRAL_READS.tb_interface).toContain('vendor_only')
    expect(CENTRAL_WRITES.tb_interface.insert).toContain('vendor_only')
    expect(CENTRAL_WRITES.tb_interface.update).toContain('vendor_only')
  })

  it('o GRANT da conta do serviço que o ato da janela gera traz vendor_only no SELECT, no INSERT e no UPDATE da tb_interface', () => {
    for (const production of [false, true]) {
      const line = serviceAccountGrants(production).find(s => s.includes('`setes_central`.`tb_interface`'))
      expect(line).toBeDefined()
      expect(line).toMatch(/SELECT \([^)]*`vendor_only`[^)]*\)/)
      expect(line).toMatch(/INSERT \([^)]*`vendor_only`[^)]*\)/)
      expect(line).toMatch(/UPDATE \([^)]*`vendor_only`[^)]*\)/)
    }
  })

  it('sem a marca legível no central (antes do 89, ou sem o GRANT da coluna), a auth-api não sobe', async () => {
    const pool = {
      query: jest.fn(async (sql: string) => {
        if (/\btb_interface\b/.test(sql) && /\bvendor_only\b/.test(sql)) {
          throw Object.assign(new Error("Unknown column 'vendor_only' in 'field list'"), { code: 'ER_BAD_FIELD_ERROR' })
        }
        return [[], []]
      }),
    }
    await expect(assertCentralReadable(pool as any)).rejects.toThrow(/tb_interface ilegível \(ER_BAD_FIELD_ERROR\).*vendor_only/)
  })
})

describe('T2 — o "vendável" (D-PV35) sai da marca, não do nome do grupo', () => {
  it("(a) vendável = T ou R com a marca 'N'; com 'S' não; trocar só o grupo não muda nada", () => {
    expect(isSellableInterface({ kind: 'T', vendorOnly: 'N', groupDefault: 'Cadastros' })).toBe(true)
    expect(isSellableInterface({ kind: 'R', vendorOnly: 'N', groupDefault: null })).toBe(true)
    expect(isSellableInterface({ kind: 'T', vendorOnly: 'S', groupDefault: 'Cadastros' })).toBe(false)
    expect(isSellableInterface({ kind: 'C', vendorOnly: 'N', groupDefault: 'Cadastros' })).toBe(false)
    // o grupo "Super" com a marca do cliente é vendável; a tela da Setes noutro grupo não é
    expect(isSellableInterface({ kind: 'T', vendorOnly: 'N', groupDefault: 'Super' })).toBe(true)
    expect(isSellableInterface({ kind: 'T', vendorOnly: 'S', groupDefault: 'Vendas' })).toBe(false)
  })

  it("(b) a lista vendável filtra por i.vendor_only = 'N' e não manda mais o nome do grupo", async () => {
    const q = { query: jest.fn(async (_sql: string, _params?: unknown[]) => [[], []]) }
    await listInterfacesWithGrant('setes_setes', 7, { sellableOnly: true }, q as any)
    const [sql, params] = q.query.mock.calls[0] as unknown as [string, unknown[]]
    expect(sql.replace(/\s+/g, ' ')).toMatch(/AND i\.kind IN \('T', 'R'\) AND i\.vendor_only = 'N'/)
    expect(sql).not.toMatch(/group_default <> \?/)
    expect(params).toEqual([7])
    await listInterfacesWithGrant('setes_setes', 7, {}, q as any)
    expect(String(q.query.mock.calls[1][0])).not.toMatch(/vendor_only = 'N'/)
  })
})

// (h) a cerca do setes-api:MENU.E3.P6 (`menu-e3-p6-no-super-literal.test.ts`, setes-api b6a24f2): nenhum literal 'Super' decide no src.
// O perfil 'super' (minúsculo) dos vínculos é outra coisa e não casa: a expressão tem a caixa exata.
const SRC = path.join(__dirname, '..')
function productionFiles(dir = SRC, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) { if (e.name !== '__tests__' && e.name !== 'node_modules') productionFiles(full, out) }
    else if (e.name.endsWith('.ts')) out.push(full)
  }
  return out
}
/** As linhas de código: tira as de comentário (as que começam por //, *, /* ou --, depois do recuo). */
const superHits = (text: string) => text.split(/\r?\n/).map((l, i) => ({ n: i + 1, l }))
  .filter(({ l }) => !/^\s*(\/\/|\*|\/\*|--)/.test(l) && /['"]Super['"]/.test(l))

describe('T2 — (h) o nome "Super" não decide nada no src', () => {
  it('a cerca acha o literal num texto de código e ignora comentário e o perfil minúsculo', () => {
    const sample = ["export const SUPER_GROUP = 'Super'", "// o grupo 'Super' é só rótulo", " * 'Super' em JSDoc", "if (kind === 'super') x()"].join('\n')
    expect(superHits(sample).map(h => h.n)).toEqual([1])
  })

  it("nenhuma linha de código fora de __tests__ tem o literal 'Super' (caixa exata)", () => {
    const hits: string[] = []
    for (const f of productionFiles()) {
      for (const { n, l } of superHits(fs.readFileSync(f, 'utf8'))) hits.push(`${path.relative(SRC, f).split(path.sep).join('/')}:${n}: ${l.trim()}`)
    }
    expect(hits).toEqual([])
  })
})
