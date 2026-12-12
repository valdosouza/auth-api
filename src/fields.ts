/**
 * SUPERFÍCIE da regra pura do motor de campos — `auth-api/fields` (`auth-api:AUTH.E2.P4.T5`; D-CF6, D-CF7 e D-CF10 de
 * `prompts/prompt_frente_campos_todas_telas.md`; D-AU25).
 *
 * Peça PURA (sem banco, sem HTTP, sem tipo de token): o catálogo técnico apertado pelo ajuste do cliente e a conferência do salvar. É o
 * ÚNICO subpath do pacote da auth-api (`exports` só `./fields`): o setes-api a importa pelo adaptador `@shared/field-config`
 * (`setes-api:AUTH.E7.P1`), e o serviço da auth-api pelo dele (`src/field-config/`). Origem: `fiscal-api src/fields.ts` @ v6.1.0 (a
 * superfície; a regra, literal, em `./fields/fields`).
 */
export * from './fields/fields'
