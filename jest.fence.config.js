/**
 * CERCA DE IGUALDADE contra as irmãs (auth-api:AUTH.E2.P6, D-AU38): só os *.fence.test.ts. Lê o setes-api, a nfse-api, a nfe-api e o
 * setes-app irmãos (só leitura — D-GP55) e roda o gateway do setes-api sem banco. Fora do `npm test`, que o `scripts/pack-release.mjs`
 * roda num clone sem irmãs.
 */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/fence/**/*.fence.test.ts'],
  setupFiles: ['<rootDir>/src/test-setup/env.ts'],
}
