// Origem: `setes-api src/shared/list/index.ts` @ `aa94dc0`.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`).
export {
  PAGE_SIZE_OPTIONS, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, MAX_PAGE,
  parseListQuery, pagedEnvelope, escapeLike,
} from './list-query'
export type { ListQuery, PagedRows } from './list-query'
export {
  compileCriteria, publicCriteria, NO_CRITERIA,
  MAX_CRITERIA_LENGTH, MAX_CRITERIA_KEYS, MAX_TEXT_LENGTH, MAX_RANGE_MAGNITUDE,
} from './search-criteria'
export type {
  SearchCriterion, PublicSearchCriterion, CriterionKind, CompiledCriteria,
} from './search-criteria'
