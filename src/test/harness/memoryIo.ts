import { MemoryCache } from './memoryCache'
import { MemoryDb } from './memoryDb'

export interface SentMail {
    to: string
    from?: string
    subject?: string
    html?: string
}

/**
 * 在导入任何业务模块前注入安全的离线测试环境变量默认值，
 * 避免依赖 .env 或触发真实数据库连接 / 过高的 Argon2id 内存与迭代开销。
 */
export const applyOfflineTestEnv = () => {
    const defaults: Record<string, string> = {
        APP_PRODUCTION: 'false',
        APP_PORT: '3005',
        APP_SECRET: 'test-offline-secret-key-at-least-32-chars!!',
        APP_DOMAIN: 'http://localhost:3005',
        APP_CORS_ORIGIN: 'http://localhost',
        APP_ALLOW_REGISTER: 'true',
        APP_SESSION_EXPIRE_DAYS: '30',
        APP_SESSION_ROTATE_DAYS: '14',
        APP_INTROSPECT_EXPIRE_DAYS: '7',
        APP_INTROSPECT_ROTATE_DAYS: '3',
        APP_ARGON2_MEMORY_COST: '1024',
        APP_ARGON2_TIME_COST: '1',
        APP_ARGON2_PARALLELISM: '1',
        APP_ARGON2_MAX_CONCURRENCY: '4',
        APP_DEBUG: 'false',
        APP_LOG_LEVEL: 'ERROR',
        APP_DATABASE_URL: 'postgresql://test:test@localhost:5432/passport_test',
        APP_CACHE_TYPE: 'redis',
        APP_REDIS_HOST: '127.0.0.1',
        APP_REDIS_PORT: '6379',
        APP_REDIS_DB: '15',
        APP_VERIFIER_SALT: 'test-verifier-salt',
        APP_SMTP_SECURE: 'ssl',
        APP_SMTP_HOST: 'localhost',
        APP_SMTP_PORT: '465',
        APP_SMTP_SENDER_NAME: 'Passport Test',
        APP_SMTP_USER: 'noreply@test.local',
        APP_SMTP_PASSWD: 'test-smtp-pass'
    }

    for (const [key, val] of Object.entries(defaults)) {
        if (!process.env[key]) {
            process.env[key] = val
        }
    }
    // 测试中始终使用低开销 Argon2id 加快运行速度，并静默日志
    process.env.APP_ARGON2_MEMORY_COST = '1024'
    process.env.APP_ARGON2_TIME_COST = '1'
    process.env.APP_ARGON2_PARALLELISM = '1'
    process.env.APP_ARGON2_MAX_CONCURRENCY = '4'
    process.env.APP_LOG_LEVEL = 'ERROR'
    process.env.APP_DEBUG = 'false'
}

applyOfflineTestEnv()

export const memoryDb = new MemoryDb()
export const memoryCache = new MemoryCache()
export const mailOutbox: SentMail[] = []

export const resetOfflineIo = async () => {
    memoryDb.reset()
    await memoryCache.clearCache()
    mailOutbox.length = 0
}

/**
 * 从内存收件箱中提取指定邮箱最新收到的 OTP 验证码
 */
export const getLatestOtp = (email: string): string | null => {
    const normalized = email.trim().toLowerCase()
    for (let i = mailOutbox.length - 1; i >= 0; i--) {
        const mail = mailOutbox[i]
        if (mail.to.trim().toLowerCase() !== normalized) continue
        const html = mail.html ?? ''
        // 匹配 mailTemplates.verificationEmail 中的大字号 OTP 容器
        const match = html.match(/letter-spacing:\s*8px[^>]*>([^<]+)</)
        if (match?.[1]) return match[1].trim()
    }
    return null
}

/**
 * 供 jest.mock('@repo/index.repo', ...) 使用的最小存储边界替身
 */
export const createIndexRepoStub = () => ({
    db: memoryDb,
    runInTransaction: async <T>(callback: () => Promise<T>) => callback()
})

/**
 * 供 jest.mock('@repo/cache.repo', ...) 使用的最小缓存边界替身
 */
export const createCacheRepoStub = () => ({
    cache: memoryCache
})

/**
 * 供 jest.mock('nodemailer', ...) 使用的最小邮件边界替身
 */
export const createNodemailerStub = () => ({
    __esModule: true,
    default: {
        createTransport: () => ({
            verify: (cb?: (err: Error | null) => void) => cb?.(null),
            sendMail: async (options: { to: string; from?: string; subject?: string; html?: string }) => {
                mailOutbox.push({
                    to: options.to,
                    from: options.from,
                    subject: options.subject,
                    html: options.html
                })
                return { accepted: [options.to], rejected: [], messageId: `test-mail-${mailOutbox.length}` }
            }
        })
    }
})
