import { MemoryCache } from './memoryCache'
import { MemoryDb } from './memoryDb'

export interface CapturedMail {
    to: string
    from?: string
    subject?: string
    html?: string
}

/**
 * 在加载业务模块前注入安全的测试默认环境变量（不覆盖已显式设置的项，
 * 并强制降低 Argon2id 参数开销以保证测试速度）。
 */
export const applyTestEnvDefaults = () => {
    const defaults: Record<string, string> = {
        APP_PRODUCTION: 'false',
        APP_PORT: '3005',
        APP_SECRET: 'test-passport-secret-key-for-cookie-signing-32bytes',
        APP_DOMAIN: 'http://localhost:3005',
        APP_CORS_ORIGIN: 'http://localhost',
        APP_ALLOW_REGISTER: 'true',
        APP_SESSION_EXPIRE_DAYS: '30',
        APP_SESSION_ROTATE_DAYS: '14',
        APP_INTROSPECT_EXPIRE_DAYS: '7',
        APP_INTROSPECT_ROTATE_DAYS: '3',
        APP_DATABASE_URL: 'postgresql://test:test@localhost:5432/passport_test',
        APP_CACHE_TYPE: 'redis',
        APP_REDIS_HOST: 'localhost',
        APP_REDIS_PORT: '6379',
        APP_REDIS_DB: '1',
        APP_VERIFIER_SALT: 'test-verifier-salt',
        APP_LOG_LEVEL: 'ERROR',
        APP_DEBUG: 'false'
    }

    for (const [k, v] of Object.entries(defaults)) {
        if (!process.env[k]) {
            process.env[k] = v
        }
    }

    // 测试环境统一用低开销 Argon2id，既跑真实哈希校验又保持毫秒级速度
    process.env.APP_ARGON2_MEMORY_COST = '1024'
    process.env.APP_ARGON2_TIME_COST = '1'
    process.env.APP_ARGON2_PARALLELISM = '1'
    process.env.APP_ARGON2_MAX_CONCURRENCY = '4'
    process.env.APP_LOG_LEVEL = 'ERROR'
}

export const memoryDb = new MemoryDb()
export const memoryCache = new MemoryCache()
export const mailOutbox: CapturedMail[] = []

export const createMemoryNodemailer = () => ({
    createTransport: () => ({
        verify: (_cb?: (err: Error | null) => void) => {
            if (_cb) _cb(null)
        },
        sendMail: async (msg: { to: string; from?: string; subject?: string; html?: string }) => {
            mailOutbox.push({
                to: msg.to,
                from: msg.from,
                subject: msg.subject,
                html: msg.html
            })
            return { accepted: [msg.to], rejected: [], messageId: `test-${mailOutbox.length}` }
        }
    })
})

export const resetOfflineEnv = async () => {
    memoryDb.reset()
    await memoryCache.clearCache()
    mailOutbox.length = 0
}
