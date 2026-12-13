// Origem: `setes-api src/shared/field-config/field-config.repository.ts` @ `aa94dc0`.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`).
// Diferenças da cópia (auth-api:AUTH.E2.P4, mudança 5): o banco central pelo nome validado (`central()` — a suíte usa a cópia
// `auth_api_adv*`); o schema do cliente pelo validador ÚNICO (`src/db/tenant-schema.ts`, D-AU26) no lugar do `assertSchemaName`.
import pool, { Queryable } from '../db/connection'
import { central } from '../db/central'
import { tenantSchemaSql } from '../db/tenant-schema'
import type { CatalogFieldRow, FieldConfigRow } from '../fields'

/** Baseline técnico da interface (catálogo central). */
export async function listCatalogFields(interfaceId: number, q: Queryable = pool): Promise<CatalogFieldRow[]> {
  const [rows] = await q.query<any[]>(
    `SELECT field_name AS fieldName, table_name AS tableName, kind, required
       FROM ${central()}.tb_interface_has_field
      WHERE tb_interface_id = ? AND deleted = 'N'
      ORDER BY field_name`,
    [interfaceId]
  )
  return rows as CatalogFieldRow[]
}

/** Especialização do estabelecimento para a interface (schema do cliente). */
export async function listFieldConfig(
  schemaName: string, institutionId: number, interfaceId: number, q: Queryable = pool,
): Promise<FieldConfigRow[]> {
  const [rows] = await q.query<any[]>(
    `SELECT field_name AS fieldName, field_caption AS fieldCaption, required, mask
       FROM ${tenantSchemaSql(schemaName)}.tb_institution_has_field
      WHERE tb_institution_id = ? AND tb_interface_id = ? AND deleted = 'N'`,
    [institutionId, interfaceId]
  )
  return rows as FieldConfigRow[]
}

/** Interface do módulo pelo i18n_key. null = módulo sem catálogo de campos. */
export async function findInterfaceIdByKey(moduleKey: string, q: Queryable = pool): Promise<number | null> {
  const [rows] = await q.query<any[]>(
    `SELECT id FROM ${central()}.tb_interface WHERE i18n_key = ? AND deleted = 'N' LIMIT 1`,
    [moduleKey]
  )
  return rows.length > 0 ? Number(rows[0].id) : null
}
