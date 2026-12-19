import { execSync } from 'node:child_process'

import { defineConfig } from 'tsup'

const resolveCommitHash = () => {
    const envSha = process.env.GIT_COMMIT_SHA?.trim()
    if (envSha) return envSha.slice(0, 6)
    try {
        return execSync('git rev-parse --short=6 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
            .toString()
            .trim()
    } catch {
        return 'unknown'
    }
}

const commitHash = resolveCommitHash()
const currentVersion = process.env.npm_package_version || '0.0.0'

export default defineConfig({
    entry: ['src/app.ts'],
    format: ['esm'],
    dts: true,
    clean: true,
    minify: true,
    minifyIdentifiers: true,
    sourcemap: true,

    target: 'node24',
    tsconfig: './tsconfig.json',

    external: ['@prisma/client', '@fastify/cookie', '@fastify/cors', '@fastify/static'],

    env: {
        version: currentVersion,
        build: commitHash
    },

    shims: true,
    esbuildOptions(options) {
        options.platform = 'node'
        options.banner = {
            js: `import { createRequire } from 'module';
const require = createRequire(import.meta.url);`
        }
    }
})
