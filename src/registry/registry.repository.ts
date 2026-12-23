// Os ESCRITORES do registro no banco central (auth-api:AUTH.E2.P4, mudança 6) — o repositório de escritor da cerca
// `access-write-fence.test.ts`: não abre conexão nem transação, só recebe a de `withAccessWrite` (o fato da janela já lido e travado).
// Origem: `setes-api src/modules/privileges/privileges.repository.ts` e `src/modules/interfaces/interfaces.repository.ts` @ `aa94dc0`.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`). Diferença da cópia: a transação é de quem chama
// (no setes-api cada função abria a sua, e o `syncInterfacePrivileges` rodava fora da do `tb_interface`).
import type { Queryable } from '../db/connection'
import { central } from '../db/central'
import type { InterfaceInput } from './interfaces'

// ── tb_privilege ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** id MAX(id)+1 com FOR UPDATE na transação de quem chama (a tabela não tem auto_increment). */
export async function insertPrivilege(conn: Queryable, description: string): Promise<number> {
  const [rows] = await conn.query<any[]>(`SELECT COALESCE(MAX(id), 0) + 1 AS nextId FROM ${central()}.tb_privilege FOR UPDATE`)
  const id = Number((rows as any[])[0].nextId)
  await conn.query(
    `INSERT INTO ${central()}.tb_privilege (id, description, created_at, updated_at) VALUES (?, ?, NOW(), NOW())`, [id, description])
  return id
}

export async function updatePrivilege(conn: Queryable, id: number, description: string): Promise<void> {
  await conn.query(`UPDATE ${central()}.tb_privilege SET description = ?, updated_at = NOW() WHERE id = ?`, [description, id])
}

export async function deletePrivilege(conn: Queryable, id: number): Promise<void> {
  await conn.query(`UPDATE ${central()}.tb_privilege SET deleted = 'S', updated_at = NOW() WHERE id = ?`, [id])
}

// ── tb_interface + tb_interface_has_privilege ────────────────────────────────────────────────────────────────────────────────────────

/**
 * id MAX(id)+1 com FOR UPDATE na transação de quem chama. A marca `vendor_only` (auth-api:AUTH.E4.P1, PM-33) é NOT NULL sem DEFAULT no
 * central: quem cria a tela a manda (sem ela, o banco recusa). Na alteração, ausente = fica a que está (COALESCE).
 */
export async function insertInterface(conn: Queryable, input: InterfaceInput): Promise<number> {
  const [rows] = await conn.query<any[]>(`SELECT COALESCE(MAX(id), 0) + 1 AS nextId FROM ${central()}.tb_interface FOR UPDATE`)
  const id = Number((rows as any[])[0].nextId)
  await conn.query(
    `INSERT INTO ${central()}.tb_interface
       (id, group_default, i18n_key, description, kind, vendor_only, \`position\`, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
    [id, input.groupDefault ?? null, input.i18nKey ?? null, input.description, input.kind ?? 'T', input.vendorOnly ?? null, input.position ?? null]
  )
  return id
}

export async function updateInterface(conn: Queryable, id: number, input: InterfaceInput): Promise<void> {
  await conn.query(
    `UPDATE ${central()}.tb_interface
     SET group_default = ?, i18n_key = ?, description = ?, kind = ?, vendor_only = COALESCE(?, vendor_only), \`position\` = ?,
         updated_at = NOW()
     WHERE id = ?`,
    [input.groupDefault ?? null, input.i18nKey ?? null, input.description, input.kind ?? 'T', input.vendorOnly ?? null, input.position ?? null, id]
  )
}

export async function deleteInterface(conn: Queryable, id: number): Promise<void> {
  await conn.query(`UPDATE ${central()}.tb_interface SET deleted = 'S', updated_at = NOW() WHERE id = ?`, [id])
}

/**
 * Sincroniza `tb_interface_has_privilege` com os ids da tela, na transação de quem chama: selecionados → INSERT … ON DUPLICATE KEY
 * UPDATE (reativa o excluído); não selecionados → deleted='S'.
 */
export async function syncInterfacePrivileges(conn: Queryable, interfaceId: number, privilegeIds: number[]): Promise<void> {
  const C = central()
  if (privilegeIds.length > 0) {
    const values = privilegeIds.map(() => `(?, ?, 'S', NOW(), NOW(), 'N')`).join(', ')
    const params = privilegeIds.flatMap(privilegeId => [interfaceId, privilegeId])
    await conn.query(
      `INSERT INTO ${C}.tb_interface_has_privilege
         (tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted)
       VALUES ${values}
       ON DUPLICATE KEY UPDATE active = 'S', deleted = 'N', updated_at = NOW()`,
      params
    )
    await conn.query(
      `UPDATE ${C}.tb_interface_has_privilege
       SET deleted = 'S', updated_at = NOW()
       WHERE tb_interface_id = ? AND deleted = 'N' AND tb_privilege_id NOT IN (?)`,
      [interfaceId, privilegeIds]
    )
  } else {
    await conn.query(
      `UPDATE ${C}.tb_interface_has_privilege
       SET deleted = 'S', updated_at = NOW()
       WHERE tb_interface_id = ? AND deleted = 'N'`,
      [interfaceId]
    )
  }
}
