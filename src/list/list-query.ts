// Origem: `setes-api src/shared/list/list-query.ts` @ `aa94dc0`.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`).
// Diferenças da cópia (auth-api:AUTH.E2.P4, mudança 6): a sessão é a viva (`req.institution`, `LiveSession`): a config `page_size` e a zona pelas versões que recebem schema/estabelecimento/usuário.
import { Request } from 'express'
import { getConfigContentFor } from '../interface-config'
import { CompiledCriteria, NO_CRITERIA, SearchCriterion, compileCriteria } from './search-criteria'
import { DEFAULT_TIME_ZONE, institutionZoneFor } from './support'

/**
 * Contrato de paginação das listas de pesquisa (prompt_paginacao_telas_pesquisa.md).
 *
 * Decisões: D3 (envelope { ok, data, page, pageSize, total }; endpoint adaptado
 * responde paginado SEMPRE — sem `page` na query = página 1 com default),
 * D4 (sem `pageSize` na query, o default vem da config `page_size` do módulo,
 * resolvida usuário → institution → default pelo Framework de Configurações —
 * a preferência persistida do usuário vale em qualquer dispositivo),
 * D5 (opções de UI 10/25/50/100, default 25, teto absoluto 200 — a API clampa,
 * nunca rejeita) e D10 (LIMIT/OFFSET nesta fase).
 *
 * Todo repository de lista adaptado troca o `LIMIT 200` fixo por
 * `LIMIT ? OFFSET ?` e ganha a contagem irmã com a MESMA cláusula WHERE (D2) —
 * predicados de escopo (institution, carteira do vendedor, soft delete) valem
 * para os dois SELECTs por construção.
 */

export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const
export const DEFAULT_PAGE_SIZE = 25
export const MAX_PAGE_SIZE = 200
// Teto do page (gate adversarial 2026-08-04): sem ele, page=1e21 passa no
// Number.isInteger e o offset em notação exponencial quebra o LIMIT/OFFSET
// do MySQL — 500 em qualquer lista paginada. Clamp, nunca rejeita (D5).
export const MAX_PAGE = 1_000_000

export interface ListQuery {
  filter:   string
  page:     number   // 1-based
  pageSize: number
  offset:   number   // derivado: (page - 1) * pageSize
  /** Pesquisa avançada (D-BA1): fragmento `AND (...)` compilado contra a lista
   *  branca do módulo — o repository anexa `criteria.sql` ao WHERE e
   *  `criteria.params` aos params, nos DOIS SELECTs (página e COUNT). */
  criteria: CompiledCriteria
}

export { escapeLike } from './escape-like'

function toInt(value: unknown, fallback: number): number {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : fallback
}

/**
 * Lê e CLAMPA filter/page/pageSize da query string (valor inválido = default).
 * Com [searchCriteria] (lista branca do módulo) compila `?criteria=<json>`.
 * Com [moduleKey], o default de pageSize sai da config `page_size` do módulo
 * (módulo sem catálogo ou request sem JWT caem no DEFAULT_PAGE_SIZE).
 */
export async function parseListQuery(
  req: Request, moduleKey?: string, searchCriteria?: readonly SearchCriterion[]
): Promise<ListQuery> {
  // Pesquisa avançada (D-BA1): valida ANTES de qualquer I/O. Módulo sem
  // critérios declarados + `criteria` enviado = chave desconhecida (400).
  // Critério de data sobre DATETIME precisa da zona do estabelecimento (Q-BA14).
  const needsZone = req.query.criteria !== undefined && req.institution
    && (searchCriteria ?? []).some(c => c.storage === 'datetime')
  const zone = needsZone ? await institutionZoneFor(req.institution!.schemaName, req.institution!.institutionId) : DEFAULT_TIME_ZONE
  const criteria = req.query.criteria === undefined
    ? NO_CRITERIA
    : compileCriteria(req.query.criteria, searchCriteria, zone)
  const filter = String(req.query.filter ?? '')
  const page   = Math.min(toInt(req.query.page, 1), MAX_PAGE)

  let fallback = DEFAULT_PAGE_SIZE
  if (moduleKey && req.query.pageSize === undefined && req.institution) {
    const s = req.institution
    const configured = await getConfigContentFor(s.schemaName, s.institutionId, s.userId, moduleKey, 'page_size')
    fallback = toInt(configured, DEFAULT_PAGE_SIZE)
  }
  const pageSize = Math.min(toInt(req.query.pageSize, fallback), MAX_PAGE_SIZE)

  return { filter, page, pageSize, offset: (page - 1) * pageSize, criteria }
}

/** Par (linhas da página, total com o mesmo WHERE) que os repositories devolvem. */
export interface PagedRows<T> {
  rows:  T[]
  total: number
}

/** Corpo da resposta paginada — metadados no topo, `data` segue sendo o array (D3). */
export function pagedEnvelope<T>(query: ListQuery, result: PagedRows<T>) {
  return {
    ok:       true as const,
    data:     result.rows,
    page:     query.page,
    pageSize: query.pageSize,
    total:    result.total,
  }
}
