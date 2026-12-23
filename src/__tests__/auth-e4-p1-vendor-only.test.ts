// auth-api:AUTH.E4.P1 (PM-33, SETES-APP#40): a marca "tela só da Setes" — `setes_central.tb_interface.vendor_only` 'S'/'N', NOT NULL sem
// DEFAULT, criada só pelo script central 89 do setes-api:MENU.E3.P6 (Vault/projetos/setes-api/SUBJECT/MENU/parecer-menu-e3-p6-marca-tela-da-setes.md
// §9). Ficha: Vault/projetos/auth-api/SUBJECT/AUTH/ficha-auth-e4-p1-marca-vendor-only.md.
import { CENTRAL_READS, CENTRAL_WRITES, assertCentralReadable } from '../login/central-readiness'
import { serviceAccountGrants } from '../ops/window-act'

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
