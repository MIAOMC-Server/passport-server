/** @type {import('ts-jest').JestConfigWithTsJest} */
const { pathsToModuleNameMapper } = require('ts-jest')
const { compilerOptions } = require('./tsconfig.json')

module.exports = {
    preset: 'ts-jest',
    testEnvironment: 'node',
    roots: ['<rootDir>/src'],
    testMatch: ['**/test/**/*.test.ts'],
    clearMocks: true,
    moduleFileExtensions: ['ts', 'js', 'json'],
    moduleNameMapper: pathsToModuleNameMapper(compilerOptions.paths || {}, { prefix: '<rootDir>/' }),
    // cookie@2 仅提供 ESM 产物，fastify.inject -> light-my-request 会加载它；兼容 pnpm (.pnpm/cookie@*) 与普通 node_modules 布局
    transformIgnorePatterns: ['node_modules[\\\\/](?!\\.pnpm[\\\\/]cookie@|cookie[\\\\/])'],
    transform: {
        '^.+\\.[tj]sx?$': ['ts-jest', { tsconfig: { ...compilerOptions, allowJs: true } }]
    }
}
