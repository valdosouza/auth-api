/**
 * Configuração do banco da auth-api (D-AU4): o banco PRÓPRIO `auth_api`, na mesma instância MySQL do produto (D-F9).
 *
 * O nome é conferido antes de qualquer conexão:
 *  - nunca `setes_*` (casaria com o SCHEMA_RE dos schemas de cliente — PADROES_BANCO §11.1);
 *  - só `auth_api` ou uma cópia DESCARTÁVEL `auth_api_adv*` (a suíte ao vivo cria e apaga as suas — molde D-F53 da nfse-api);
 *  - em produção, só `auth_api`.
 */
export const AUTH_DB_NAME = 'auth_api'
export const DISPOSABLE_DB_RE = /^auth_api_adv[a-z0-9_]*$/

export interface AuthDbConfig {
  host:     string
  port:     number
  user:     string
  password: string
  /** `auth_api` (ou `auth_api_adv*` no dev/teste). */
  database: string
  connectionLimit?: number
}

export function assertAuthDbName(name: string, opts: { production?: boolean } = {}): string {
  const db = String(name ?? '')
  if (/^setes_/i.test(db)) {
    throw new Error(`O banco da auth-api não pode se chamar '${db}': setes_* é do ERP e casaria com os schemas de cliente (D-AU4, PADROES_BANCO §11.1)`)
  }
  if (db === AUTH_DB_NAME) return db
  if (DISPOSABLE_DB_RE.test(db)) {
    if (opts.production) throw new Error(`Em produção o banco da auth-api é '${AUTH_DB_NAME}' — '${db}' é cópia descartável de teste`)
    return db
  }
  throw new Error(`Banco da auth-api inválido: '${db || 'vazio'}' — só '${AUTH_DB_NAME}' (ou a cópia descartável auth_api_adv* da suíte) (D-AU4)`)
}

export function dbConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AuthDbConfig {
  const production = (env.NODE_ENV ?? '').trim().toLowerCase() === 'production'   // a mesma regra do mailer (re-gate do P3)
  const database = assertAuthDbName(env.AUTH_DB_NAME ?? AUTH_DB_NAME, { production })
  if (!env.DB_USER) throw new Error('DB_USER ausente — a auth-api conecta com o usuário próprio dela (ops/grants.sql)')
  const port = Number(env.DB_PORT ?? 3306)
  if (!Number.isInteger(port) || port <= 0) throw new Error(`DB_PORT inválida: '${env.DB_PORT}'`)
  return {
    host:     env.DB_HOST ?? 'localhost',
    port,
    user:     env.DB_USER,
    password: env.DB_PASSWORD ?? '',
    database,
    connectionLimit: env.DB_POOL_SIZE ? Number(env.DB_POOL_SIZE) : undefined,
  }
}

/** Porta do serviço (D-AU7): 3004 por padrão — 3000–3003 são do setes-api, setes-sync, nfse-api e nfe-api. */
export const DEFAULT_PORT = 3004

export function portFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const port = Number(env.PORT ?? DEFAULT_PORT)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error(`PORT inválida: '${env.PORT}'`)
  return port
}
