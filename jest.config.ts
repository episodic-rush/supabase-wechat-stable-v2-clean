import type { Config } from '@jest/types'

const config: Config.InitialOptions = {
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.spec.ts', '**/*.test.ts'],
  clearMocks: false,
  testTimeout: 30000,
  transform: {
    '^.+\\.(t|j)sx?$': [
      'ts-jest',
      {
        // The library sources are WeChat-mini-program flavoured (globals such as
        // `wx`/`uni`), so type errors there must not fail the test run.
        diagnostics: false,
        tsconfig: {
          module: 'CommonJS',
          target: 'ES2018',
          strict: false,
          allowJs: true,
          esModuleInterop: true,
          allowSyntheticDefaultImports: true,
          moduleResolution: 'Node',
          resolveJsonModule: true,
        },
      },
    ],
  },
  collectCoverage: false,
  coverageDirectory: './tests/coverage',
  coverageReporters: ['json', 'html', 'lcov'],
  collectCoverageFrom: ['./src/**/*.{js,ts}', '!**/node_modules/**', '!**/vendor/**'],
}
export default config
