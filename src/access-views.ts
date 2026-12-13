/**
 * SUPERFÍCIE do texto das views do veredito — `auth-api/access-views` (`auth-api:AUTH.E2.P5`; D-AU35, D-AU36). A auth-api é dona do texto;
 * o setes-api o aplica em cada schema de cliente pela migration dele (`tenantViewStatements`, `setes-api:AUTH.E7.P2.T6`) e o aplicador do
 * central é `scripts/access-views.ts` (`centralViewStatements`). Peça PURA: sem banco, sem HTTP. O vetor `contract/access-views-vector.json`
 * confere o texto renderizado com os nomes de produção.
 */
export * from './access-views/views'
