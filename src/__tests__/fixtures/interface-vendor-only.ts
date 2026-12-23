// auth-api:AUTH.E4.P1 (PM-33), suposição A-3 da ficha (Vault/projetos/auth-api/SUBJECT/AUTH/ficha-auth-e4-p1-marca-vendor-only.md): os
// centrais FALSOS dos testes ao vivo nascem por `CREATE TABLE … LIKE setes_central.tb_interface`. Antes do script central 89
// (setes-api:MENU.E3.P6) o `setes_central` do dev não tem a marca `vendor_only`; este ajudante dá ao falso a FORMA FINAL do 89 — char(1)
// utf8mb4_general_ci NOT NULL, SEM DEFAULT, depois de `kind`, com o CHECK `ck_interface_vendor_only` 'S'/'N' — e não faz nada quando o
// LIKE já a trouxe (depois do 89). Chamado logo depois do LIKE, com a tabela vazia.
import type { Connection } from 'mysql2/promise'

export async function ensureInterfaceVendorOnly(root: Pick<Connection, 'query'>, database: string): Promise<'added' | 'present'> {
  const [cols] = await root.query<any[]>(
    `SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'tb_interface' AND COLUMN_NAME = 'vendor_only'`,
    [database])
  if (Number((cols as any[])[0].n) > 0) return 'present'
  await root.query(
    `ALTER TABLE \`${database}\`.\`tb_interface\`
       ADD COLUMN \`vendor_only\` char(1) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL AFTER \`kind\`,
       ADD CONSTRAINT \`ck_interface_vendor_only\` CHECK (\`vendor_only\` COLLATE utf8mb4_bin IN ('S','N'))`)
  return 'added'
}
