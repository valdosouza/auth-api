/** Suíte AO VIVO (banco do dev): só os *.live.test.ts; o `npm test` comum não os roda. */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.live.test.ts'],
  setupFiles: ['<rootDir>/src/test-setup/env.ts'],
}
