/**
 * O banco CENTRAL do produto que a auth-api LÊ (e onde escreve só o aceite do convite) — auth-api:AUTH.E2.P3, módulo NOVO.
 * Configurável por `AUTH_CENTRAL_DB` para a suíte ao vivo usar uma cópia DESCARTÁVEL com a estrutura de `setes_central`. O nome vai
 * INTERPOLADO no SQL (é identificador) — por isso só passa pelo validador abaixo, a cada leitura (nunca texto livre do ambiente no SQL):
 *   - `setes_central` (padrão) ou uma descartável `auth_api_adv*`;
 *   - em produção (`NODE_ENV=production`), só `setes_central`.
 * O que a auth-api lê/escreve lá está listado em `CENTRAL_READS` (`src/login/central-readiness.ts`) — a cerca do GRANT.
 */
export const CENTRAL_DB_DEFAULT = 'setes_central'
export const CENTRAL_DB_RE = /^(setes_central|auth_api_adv[a-z0-9_]*)$/

export function assertCentralDbName(name: string, opts: { production?: boolean } = {}): string {
  const db = String(name ?? '')
  if (!CENTRAL_DB_RE.test(db)) {
    throw new Error(`AUTH_CENTRAL_DB inválido: '${db || 'vazio'}' — só 'setes_central' (ou a cópia descartável auth_api_adv* da suíte)`)
  }
  if (opts.production && db !== CENTRAL_DB_DEFAULT) {
    throw new Error(`Em produção o banco central é '${CENTRAL_DB_DEFAULT}' — '${db}' é cópia descartável de teste`)
  }
  return db
}

/** O nome validado do banco central (lido do ambiente a cada chamada). */
export function centralDb(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.AUTH_CENTRAL_DB === undefined || env.AUTH_CENTRAL_DB === '' ? CENTRAL_DB_DEFAULT : env.AUTH_CENTRAL_DB
  return assertCentralDbName(raw, { production: (env.NODE_ENV ?? '').trim().toLowerCase() === 'production' })
}

/** `` `setes_central` `` pronto para o SQL. */
export function central(env: NodeJS.ProcessEnv = process.env): string {
  return `\`${centralDb(env)}\``
}
