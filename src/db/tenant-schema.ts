/**
 * O validador ÚNICO do nome do schema de cliente (auth-api:AUTH.E2.P4, mudança 3; D-AU26: "o MESMO validador do serviço" nas procedures).
 * O nome vai INTERPOLADO no SQL (é identificador — `PREPARE` nas procedures da D-AU26, `${schema}.tabela` no serviço): só passa por aqui.
 *
 * Aceito:
 *   - `setes_<algo>`: `CHAR_LENGTH ≤ 64` (o limite do identificador), só `[a-z0-9_]`, prefixo `setes_` com pelo menos um caractere depois,
 *     e NUNCA `setes_central` (o central não é schema de cliente — a escrita nele é por coluna, D-AU4);
 *   - SÓ FORA DA PRODUÇÃO, a cópia descartável `auth_api_adv[a-z0-9_]*` da suíte (molde `src/db/central.ts`, `CENTRAL_DB_RE`): sem ela as
 *     provas ao vivo não passavam pelo token nem pelas procedures.
 * A conferência é por LISTA DE CARACTERES e comprimento, não só por âncora: o `$` do PCRE (o REGEXP do MariaDB) casa antes de uma quebra de
 * linha final (PADROES_BANCO §11 regra 16) — a procedure confere do mesmo jeito (`ops/tenant-writers.sql`). O vetor de nomes
 * `src/db/tenant-schema.vector.json` passa igual na sessão, no token e nas procedures.
 * Antes deste módulo a sessão e o token tinham cada um um `SCHEMA_RE` local (`/^setes_[a-z0-9_]+$/`, que aceitava `setes_central`).
 */
export const TENANT_SCHEMA_MAX_LENGTH = 64
export const TENANT_SCHEMA_PREFIX = 'setes_'
export const CENTRAL_SCHEMA = 'setes_central'
export const DISPOSABLE_SCHEMA_PREFIX = 'auth_api_adv'
const ALLOWED_CHARS = /^[a-z0-9_]*$/

export interface TenantSchemaPolicy { production: boolean }

/** Produção pela MESMA regra do mailer e do token (espaços e caixa normalizados). */
export function tenantSchemaPolicy(env: NodeJS.ProcessEnv = process.env): TenantSchemaPolicy {
  return { production: (env.NODE_ENV ?? '').trim().toLowerCase() === 'production' }
}

/** O nome é de um schema de cliente que a auth-api pode tocar? */
export function isTenantSchema(name: unknown, policy: TenantSchemaPolicy = tenantSchemaPolicy()): name is string {
  if (typeof name !== 'string') return false
  if (name.length === 0 || name.length > TENANT_SCHEMA_MAX_LENGTH) return false
  for (const ch of name) if (!ALLOWED_CHARS.test(ch)) return false
  if (name.startsWith(TENANT_SCHEMA_PREFIX)) return name.length > TENANT_SCHEMA_PREFIX.length && name !== CENTRAL_SCHEMA
  return !policy.production && name.startsWith(DISPOSABLE_SCHEMA_PREFIX)
}

/** O nome validado, ou falha alto (nunca texto livre no SQL). */
export function assertTenantSchema(name: unknown, policy: TenantSchemaPolicy = tenantSchemaPolicy()): string {
  if (!isTenantSchema(name, policy)) throw new Error(`schema de cliente inválido: ${JSON.stringify(String(name)).slice(0, 80)}`)
  return name
}

/** `` `setes_x` `` pronto para o SQL. */
export function tenantSchemaSql(name: unknown, policy: TenantSchemaPolicy = tenantSchemaPolicy()): string {
  return `\`${assertTenantSchema(name, policy)}\``
}
