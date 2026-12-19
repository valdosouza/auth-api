/** Suíte de DESEMPENHO (auth-api:AUTH.E2.P5, T2): só os *.perf.test.ts, em descartáveis; nem o `npm test` nem o `test:live` os rodam. */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.perf.test.ts'],
  setupFiles: ['<rootDir>/src/test-setup/env.ts', '<rootDir>/src/test-setup/strict-server.ts'],   // DEPLOY.E1.P1: a suíte como num servidor estrito (D-IB121)
}
