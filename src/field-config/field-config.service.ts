// Origem: `setes-api src/shared/field-config/field-config.service.ts` @ `aa94dc0`.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`).
// Diferença da cópia (auth-api:AUTH.E2.P4, mudança 5; D-CF6, D-CF10): a regra pura vem de `../fields` (o `auth-api/fields`), não do
// `fiscal-api/fields`; o erro é o `HttpError` da auth-api com o mesmo envelope e o mesmo código `REQUIRED_FIELDS`.
import { HttpError, ErrorCodes } from '../http/errors'
import { resolveFields, missingClientRequired } from '../fields'
import type { ResolvedField } from '../fields'
import { listCatalogFields, listFieldConfig, findInterfaceIdByKey } from './field-config.repository'

/**
 * ADAPTADOR FINO do motor de campos (D-CF6, D-CF10): a regra PURA é a de `auth-api/fields`; aqui ficam só a leitura (repositório), o cache
 * TTL em memória das telas resolvidas e da busca da tela pela chave e o erro HTTP 400 `REQUIRED_FIELDS`. Na `users` (dois donos — D-CF6)
 * a auth-api confere SÓ a parte que recebe (`email`, `password`, `active`), pelo `onlyFields`.
 */
export interface InstitutionPayload { schemaName: string; institutionId: number }

const TTL_MS = Number(process.env.FIELD_CONFIG_CACHE_TTL_MS ?? 60_000)

interface CacheEntry { expires: number; data: ResolvedField[] }
const cache = new Map<string, CacheEntry>()

interface KeyCacheEntry { expires: number; id: number | null }
const interfaceKeyCache = new Map<string, KeyCacheEntry>()

function cacheKey(institutionId: number, interfaceId: number): string {
  return `${institutionId}:${interfaceId}`
}

/** Catálogo × especialização do cliente (o cliente só aperta) — a regra é a da biblioteca; aqui, leitura e cache. */
export async function getResolvedFields(schemaName: string, institutionId: number, interfaceId: number): Promise<ResolvedField[]> {
  const key = cacheKey(institutionId, interfaceId)
  const hit = cache.get(key)
  if (hit && hit.expires > Date.now()) return hit.data
  const [catalog, config] = await Promise.all([
    listCatalogFields(interfaceId),
    listFieldConfig(schemaName, institutionId, interfaceId),
  ])
  const resolved = resolveFields(catalog, config)
  cache.set(key, { expires: Date.now() + TTL_MS, data: resolved })
  return resolved
}

/** Invalidação (mesmo processo; o TTL cobre o resto). */
export function invalidateFieldConfig(institutionId: number, interfaceId: number): void {
  cache.delete(cacheKey(institutionId, interfaceId))
}

/** Testes: esvazia os dois caches. */
export function clearFieldConfigCache(): void {
  cache.clear()
  interfaceKeyCache.clear()
}

export { fieldNameToCamel } from '../fields'

async function findInterfaceIdByKeyCached(moduleKey: string): Promise<number | null> {
  const hit = interfaceKeyCache.get(moduleKey)
  if (hit && hit.expires > Date.now()) return hit.id
  const id = await findInterfaceIdByKey(moduleKey)
  interfaceKeyCache.set(moduleKey, { expires: Date.now() + TTL_MS, id })
  return id
}

/**
 * Obrigatoriedade COMERCIAL no salvar: valida só os campos que o CLIENTE apertou (o baseline técnico é do DTO). `payloadPaths`: o caminho
 * do campo no payload quando a coluna não é a chave do DTO. `onlyFields`: a porta confere só as colunas que recebe (na `users`, D-CF6).
 */
export async function assertClientRequired(
  institution: InstitutionPayload,
  moduleKey: string,
  values: Record<string, unknown>,
  payloadPaths: Readonly<Record<string, string>> = {},
  onlyFields?: readonly string[],
): Promise<void> {
  const interfaceId = await findInterfaceIdByKeyCached(moduleKey)
  if (interfaceId === null) return
  const fields = await getResolvedFields(institution.schemaName, institution.institutionId, interfaceId)
  const missing = missingClientRequired(fields, values, payloadPaths, onlyFields)
  if (missing.length > 0) {
    throw new HttpError(400, 'Campos obrigatórios não preenchidos', missing, ErrorCodes.REQUIRED_FIELDS)
  }
}
