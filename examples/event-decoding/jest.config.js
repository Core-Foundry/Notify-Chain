/**
 * Jest config for the contract event decoding examples.
 *
 * Uses a relative-path wrapper for ts-jest because Jest's transform module
 * resolution breaks on directories containing a semicolon (`\;jhgf\`).
 */
module.exports = {
  transform: {
    '^.+\\.tsx?$': ['./jest-ts-transformer.js', {}],
  },
  testEnvironment: 'node',
  testMatch: ['**/__tests__/**/*.test.ts', '**/*.test.ts'],
};
