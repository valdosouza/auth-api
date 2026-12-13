// O VETOR do texto das views (auth-api:AUTH.E2.P5; D-AU35) — montado aqui para o script e o teste usarem a MESMA conta.
import { createHash } from 'crypto'
import { centralViewStatements, tenantViewStatements, VIEW_COLUMNS } from './views'

/** A conta DEFINER de exemplo do vetor (a de migração da produção ainda não tem nome — `AUTH.E2.P7.T7`). */
export const VECTOR_DEFINER = "'setes_migration'@'%'"

function entries(statements: string[]): { sql: string; sha256: string }[] {
  return statements.map(sql => ({ sql, sha256: createHash('sha256').update(sql, 'utf8').digest('hex') }))
}

export function accessViewsVector(): Record<string, unknown> {
  return {
    about: 'auth-api:AUTH.E2.P5 — o texto das views do veredito, renderizado com os nomes de produção (D-AU35). Gerado por scripts/make-access-views-vector.ts.',
    names: { central: 'setes_central', auth: 'auth_api', tenant: '(sem qualificador — a migration roda dentro do schema)', definer: VECTOR_DEFINER },
    columns: VIEW_COLUMNS,
    central_additive: entries(centralViewStatements({ central: 'setes_central', stage: 'additive', definer: VECTOR_DEFINER })),
    central_window: entries(centralViewStatements({ central: 'setes_central', auth: 'auth_api', stage: 'window', definer: VECTOR_DEFINER })),
    tenant: entries(tenantViewStatements({ central: 'setes_central' })),
  }
}
