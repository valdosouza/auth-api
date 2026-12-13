// Origem: `setes-api src/shared/interface-config/{interface-config.repository,interface-config.service}.ts` @ `aa94dc0` — só a LEITURA
// do valor efetivo de UMA configuração (`listCatalogConfigs`, `listConfigValues`, `getResolvedConfigs`, `getConfigContentFor`), de que a
// lista paginada precisa (`page_size`). A ESCRITA das configs fica no setes-api.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`).
// Diferenças da cópia (auth-api:AUTH.E2.P4, mudança 6): o central pelo nome validado (`central()`); o schema pelo validador ÚNICO (D-AU26).
import pool from '../db/connection'
import { central } from '../db/central'
import { tenantSchemaSql } from '../db/tenant-schema'
import { findInterfaceIdByKey } from '../field-config/field-config.repository'

export interface CatalogConfigRow {
  name: string; description: string; kind: string; options: string | null; defaultContent: string; scope: 'I' | 'U'
}
export interface ConfigValueRow { name: string; tbUserId: number; content: string }
export interface ResolvedConfig extends CatalogConfigRow {
  institutionContent: string | null; userContent: string | null; content: string
}

export async function listCatalogConfigs(interfaceId: number): Promise<CatalogConfigRow[]> {
  const [rows] = await pool.query<any[]>(
    `SELECT name, description, kind, options,
            default_content AS defaultContent, scope
       FROM ${central()}.tb_interface_has_config
      WHERE tb_interface_id = ? AND deleted = 'N'
      ORDER BY name`,
    [interfaceId]
  )
  return rows as CatalogConfigRow[]
}

export async function listConfigValues(
  schemaName: string, institutionId: number, interfaceId: number, userId: number
): Promise<ConfigValueRow[]> {
  const [rows] = await pool.query<any[]>(
    `SELECT name, tb_user_id AS tbUserId, content
       FROM ${tenantSchemaSql(schemaName)}.tb_institution_has_config
      WHERE tb_institution_id = ? AND tb_interface_id = ?
        AND tb_user_id IN (0, ?) AND deleted = 'N'`,
    [institutionId, interfaceId, userId]
  )
  return rows as ConfigValueRow[]
}

const TTL_MS = Number(process.env.INTERFACE_CONFIG_CACHE_TTL_MS ?? 60_000)
const cache = new Map<string, { expires: number; data: ResolvedConfig[] }>()
const interfaceKeyCache = new Map<string, { expires: number; id: number | null }>()

export function clearInterfaceConfigCache(): void {
  cache.clear()
  interfaceKeyCache.clear()
}

/** Merge valores × catálogo: usuário (só scope 'U') → estabelecimento → default do catálogo. */
export async function getResolvedConfigs(
  schemaName: string, institutionId: number, interfaceId: number, userId: number
): Promise<ResolvedConfig[]> {
  const key = `${institutionId}:${interfaceId}:${userId}`
  const hit = cache.get(key)
  if (hit && hit.expires > Date.now()) return hit.data
  const [catalog, values] = await Promise.all([
    listCatalogConfigs(interfaceId),
    listConfigValues(schemaName, institutionId, interfaceId, userId),
  ])
  const institutionByName = new Map(values.filter(v => v.tbUserId === 0).map(v => [v.name, v.content]))
  const userByName = new Map(values.filter(v => v.tbUserId !== 0).map(v => [v.name, v.content]))
  const resolved: ResolvedConfig[] = catalog.map(cat => {
    const institutionContent = institutionByName.get(cat.name) ?? null
    const userContent = cat.scope === 'U' ? (userByName.get(cat.name) ?? null) : null
    return { ...cat, institutionContent, userContent, content: userContent ?? institutionContent ?? cat.defaultContent }
  })
  cache.set(key, { expires: Date.now() + TTL_MS, data: resolved })
  return resolved
}

async function findInterfaceIdByKeyCached(moduleKey: string): Promise<number | null> {
  const hit = interfaceKeyCache.get(moduleKey)
  if (hit && hit.expires > Date.now()) return hit.id
  const id = await findInterfaceIdByKey(moduleKey)
  interfaceKeyCache.set(moduleKey, { expires: Date.now() + TTL_MS, id })
  return id
}

/** Valor EFETIVO de UMA configuração; null = não existe no catálogo. Nunca com transação aberta (vai ao pool). */
export async function getConfigContentFor(
  schemaName: string, institutionId: number, userId: number, moduleKey: string, name: string
): Promise<string | null> {
  const interfaceId = await findInterfaceIdByKeyCached(moduleKey)
  if (interfaceId === null) return null
  const configs = await getResolvedConfigs(schemaName, institutionId, interfaceId, userId)
  return configs.find(c => c.name === name)?.content ?? null
}
