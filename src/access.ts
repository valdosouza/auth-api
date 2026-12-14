/**
 * SUPERFÍCIE DO VEREDITO DE ACESSO — `auth-api/access` (auth-api:AUTH.E2.P9; D-AU40): a biblioteca que era `fiscal-api/access`
 * (`fiscal-api src/access.ts` @ afbe0ca), com o MESMO contrato, provado pelo vetor `contract/access-library-vector.json`. Lado de leitura
 * só: quem ESCREVE o registro e as concessões não passa por aqui. A troca do import é de cada consumidor (D-AU40).
 */
export * from './access/access'
