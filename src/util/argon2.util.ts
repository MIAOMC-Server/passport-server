import crypto from 'node:crypto'

import { appConfig } from '@util/getConfig.util'

export interface Argon2HashOptions {
    /** 内存开销（KiB），默认 19456（19 MiB，OWASP 推荐基线） */
    memoryCost?: number
    /** 迭代次数，默认 2 */
    timeCost?: number
    /** 并行度，默认 1 */
    parallelism?: number
    /** 盐长度（字节），默认 16 */
    saltLength?: number
    /** 输出摘要长度（字节），默认 32 */
    hashLength?: number
}

export interface Argon2InstanceOptions extends Argon2HashOptions {
    /** 最大同时执行的 Argon2 派生并发数，默认从 APP_ARGON2_MAX_CONCURRENCY 读取（默认 4，与 libuv 线程池对齐） */
    maxConcurrency?: number
    /** 并发满载时允许排队等待的最大请求数，默认 128，超出快速失败以防积压 */
    maxQueueSize?: number
}

export interface Argon2Instance {
    hash: (passwd: string, options?: Argon2HashOptions) => Promise<string>
    compare: (passwd: string, hashedPasswd: string) => Promise<boolean>
    dummyCompare: (passwd: string, options?: Argon2HashOptions) => Promise<false>
    isValidHash: (hashedPasswd: string) => boolean
    needsRehash: (hashedPasswd: string, options?: Argon2HashOptions) => boolean
}

export interface ConcurrencyLimiter {
    run: <T>(task: () => Promise<T>) => Promise<T>
}

export const createConcurrencyLimiter = (
    getMaxConcurrency: () => number,
    getMaxQueueSize: () => number,
    queueFullMessage = 'Concurrency queue is full'
): ConcurrencyLimiter => {
    let activeCount = 0
    const waitQueue: Array<() => void> = []

    const acquireSlot = async () => {
        const maxConcurrency = getMaxConcurrency()
        const maxQueueSize = getMaxQueueSize()

        if (activeCount < maxConcurrency) {
            activeCount++
            return
        }

        if (waitQueue.length >= maxQueueSize) {
            throw new Error(queueFullMessage)
        }

        await new Promise<void>((resolve) => {
            waitQueue.push(resolve)
        })
    }

    const releaseSlot = () => {
        const maxConcurrency = getMaxConcurrency()
        if (waitQueue.length > 0 && activeCount <= maxConcurrency) {
            const next = waitQueue.shift()
            if (next) {
                next()
                return
            }
        }
        activeCount = Math.max(0, activeCount - 1)
    }

    return {
        run: async <T>(task: () => Promise<T>): Promise<T> => {
            await acquireSlot()
            try {
                return await task()
            } finally {
                releaseSlot()
            }
        }
    }
}

const DEFAULT_ARGON2_OPTIONS: Required<Argon2HashOptions> = {
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
    saltLength: 16,
    hashLength: 32
}

const DEFAULT_MAX_CONCURRENCY = 4
const DEFAULT_MAX_QUEUE_SIZE = 128

// 统一的参数安全上限（同时用于生成校验与 PHC 解析校验，防止生成后无法校验锁死用户或触发 OOM）
export const ARGON2_LIMITS = {
    maxMemoryCost: 262144, // 256 MiB
    maxTimeCost: 20,
    maxParallelism: 16,
    minSaltLength: 8,
    maxSaltLength: 64,
    minHashLength: 16,
    maxHashLength: 128
} as const

const POSITIVE_INT_RE = /^[1-9]\d*$/
const BASE64_NO_PAD_RE = /^[A-Za-z0-9+/]+$/

const resolveMaxConcurrency = (override?: number): number => {
    const value = override ?? (appConfig('ARGON2_MAX_CONCURRENCY', 'number', DEFAULT_MAX_CONCURRENCY) as number)
    if (!Number.isSafeInteger(value) || value < 1) {
        throw new Error(`Invalid Argon2 maxConcurrency: ${value}`)
    }
    return value
}

const resolveMaxQueueSize = (override?: number): number => {
    const value = override ?? DEFAULT_MAX_QUEUE_SIZE
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new Error(`Invalid Argon2 maxQueueSize: ${value}`)
    }
    return value
}

const resolveHashOptions = (
    baseOptions: Argon2HashOptions,
    overrideOptions: Argon2HashOptions
): Required<Argon2HashOptions> => {
    const memoryCost =
        overrideOptions.memoryCost ??
        baseOptions.memoryCost ??
        (appConfig('ARGON2_MEMORY_COST', 'number', DEFAULT_ARGON2_OPTIONS.memoryCost) as number)
    const timeCost =
        overrideOptions.timeCost ??
        baseOptions.timeCost ??
        (appConfig('ARGON2_TIME_COST', 'number', DEFAULT_ARGON2_OPTIONS.timeCost) as number)
    const parallelism =
        overrideOptions.parallelism ??
        baseOptions.parallelism ??
        (appConfig('ARGON2_PARALLELISM', 'number', DEFAULT_ARGON2_OPTIONS.parallelism) as number)
    const saltLength = overrideOptions.saltLength ?? baseOptions.saltLength ?? DEFAULT_ARGON2_OPTIONS.saltLength
    const hashLength = overrideOptions.hashLength ?? baseOptions.hashLength ?? DEFAULT_ARGON2_OPTIONS.hashLength

    if (!Number.isSafeInteger(parallelism) || parallelism < 1 || parallelism > ARGON2_LIMITS.maxParallelism) {
        throw new Error(
            `Invalid Argon2 parallelism: ${parallelism} (must be between 1 and ${ARGON2_LIMITS.maxParallelism})`
        )
    }
    if (!Number.isSafeInteger(timeCost) || timeCost < 1 || timeCost > ARGON2_LIMITS.maxTimeCost) {
        throw new Error(`Invalid Argon2 timeCost: ${timeCost} (must be between 1 and ${ARGON2_LIMITS.maxTimeCost})`)
    }
    if (!Number.isSafeInteger(memoryCost) || memoryCost < 8 * parallelism || memoryCost > ARGON2_LIMITS.maxMemoryCost) {
        throw new Error(
            `Invalid Argon2 memoryCost: ${memoryCost} (must be between ${8 * parallelism} and ${ARGON2_LIMITS.maxMemoryCost})`
        )
    }
    if (
        !Number.isSafeInteger(saltLength) ||
        saltLength < ARGON2_LIMITS.minSaltLength ||
        saltLength > ARGON2_LIMITS.maxSaltLength
    ) {
        throw new Error(
            `Invalid Argon2 saltLength: ${saltLength} (must be between ${ARGON2_LIMITS.minSaltLength} and ${ARGON2_LIMITS.maxSaltLength})`
        )
    }
    if (
        !Number.isSafeInteger(hashLength) ||
        hashLength < ARGON2_LIMITS.minHashLength ||
        hashLength > ARGON2_LIMITS.maxHashLength
    ) {
        throw new Error(
            `Invalid Argon2 hashLength: ${hashLength} (must be between ${ARGON2_LIMITS.minHashLength} and ${ARGON2_LIMITS.maxHashLength})`
        )
    }

    return { memoryCost, timeCost, parallelism, saltLength, hashLength }
}

const toBase64NoPad = (buf: Buffer) => buf.toString('base64').replace(/=+$/, '')

const decodeStrictBase64NoPad = (raw: string): Buffer | null => {
    if (!raw || raw.length % 4 === 1 || !BASE64_NO_PAD_RE.test(raw)) {
        return null
    }
    const buf = Buffer.from(raw, 'base64')
    if (toBase64NoPad(buf) !== raw) {
        return null
    }
    return buf
}

export interface ParsedArgon2Phc {
    algorithm: crypto.Argon2Algorithm
    memory: number
    passes: number
    parallelism: number
    salt: Buffer
    hash: Buffer
}

export const parseArgon2Phc = (phc: string): ParsedArgon2Phc | null => {
    // 标准 PHC 格式：$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>（兼容省略 v=19 的情况）
    if (!phc || !phc.startsWith('$')) return null
    const parts = phc.split('$')
    if (parts.length !== 5 && parts.length !== 6) return null

    const algorithm = parts[1]
    if (algorithm !== 'argon2id' && algorithm !== 'argon2i' && algorithm !== 'argon2d') {
        return null
    }

    let cursor = 2
    if (parts.length === 6) {
        if (parts[cursor] !== 'v=19') return null
        cursor++
    }

    const rawParams = parts[cursor]
    const rawSalt = parts[cursor + 1]
    const rawHash = parts[cursor + 2]
    if (!rawParams || !rawSalt || !rawHash) return null

    const paramPairs = rawParams.split(',')
    if (paramPairs.length !== 3) return null

    const paramMap: Partial<Record<'m' | 't' | 'p', number>> = {}
    for (const pair of paramPairs) {
        const kv = pair.split('=')
        if (kv.length !== 2) return null
        const [k, v] = kv
        if (k !== 'm' && k !== 't' && k !== 'p') return null
        if (paramMap[k] !== undefined) return null
        if (!POSITIVE_INT_RE.test(v)) return null
        const num = Number(v)
        if (!Number.isSafeInteger(num)) return null
        paramMap[k] = num
    }

    const memory = paramMap.m
    const passes = paramMap.t
    const parallelism = paramMap.p
    if (
        !memory ||
        !passes ||
        !parallelism ||
        memory < 8 * parallelism ||
        memory > ARGON2_LIMITS.maxMemoryCost ||
        passes > ARGON2_LIMITS.maxTimeCost ||
        parallelism > ARGON2_LIMITS.maxParallelism
    ) {
        return null
    }

    const salt = decodeStrictBase64NoPad(rawSalt)
    const hash = decodeStrictBase64NoPad(rawHash)
    if (
        !salt ||
        !hash ||
        salt.length < ARGON2_LIMITS.minSaltLength ||
        salt.length > ARGON2_LIMITS.maxSaltLength ||
        hash.length < ARGON2_LIMITS.minHashLength ||
        hash.length > ARGON2_LIMITS.maxHashLength
    ) {
        return null
    }

    return {
        algorithm: algorithm as crypto.Argon2Algorithm,
        memory,
        passes,
        parallelism,
        salt,
        hash
    }
}

const derive = (algorithm: crypto.Argon2Algorithm, params: crypto.Argon2Parameters): Promise<Buffer> => {
    return new Promise((resolve, reject) => {
        if (typeof crypto.argon2 !== 'function') {
            reject(
                new Error(
                    'Current runtime does not support node:crypto argon2 (requires Node.js >= 24.7.0 or Bun >= 1.5.0)'
                )
            )
            return
        }
        crypto.argon2(algorithm, params, (err, derivedKey) => {
            if (err) {
                reject(err)
                return
            }
            resolve(derivedKey)
        })
    })
}

const isSupportedBunVersion = (bunVersion: string): boolean => {
    const match = /^(\d+)\.(\d+)/.exec(bunVersion)
    if (!match) return false
    const major = Number(match[1])
    const minor = Number(match[2])
    return major > 1 || (major === 1 && minor >= 5)
}

/**
 * 启动期前置校验：确保当前运行时支持 node:crypto argon2（含实际自检探针），且环境变量中的参数合法在安全范围内。
 */
export const validateArgon2Runtime = (options: Argon2InstanceOptions = {}) => {
    const bunVersion = process.versions?.bun
    if (typeof bunVersion === 'string' && !isSupportedBunVersion(bunVersion)) {
        throw new Error(`Current Bun runtime (${bunVersion}) is unsupported (requires Bun >= 1.5.0)`)
    }
    if (typeof crypto.argon2 !== 'function' || typeof crypto.argon2Sync !== 'function') {
        throw new Error(
            'Current runtime does not support node:crypto argon2 (requires Node.js >= 24.7.0 or Bun >= 1.5.0)'
        )
    }
    try {
        crypto.argon2Sync('argon2id', {
            message: 'argon2-runtime-probe',
            nonce: Buffer.alloc(16),
            memory: 8,
            passes: 1,
            parallelism: 1,
            tagLength: 16
        })
    } catch (err) {
        const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
        throw new Error(
            `Current runtime failed node:crypto argon2 self-test (requires Node.js >= 24.7.0 with OpenSSL >= 3.2 or Bun >= 1.5.0): ${detail}`,
            { cause: err }
        )
    }
    resolveHashOptions(options, {})
    resolveMaxConcurrency(options.maxConcurrency)
    resolveMaxQueueSize(options.maxQueueSize)
}

export const useArgon2 = (defaultOptions: Argon2InstanceOptions = {}): Argon2Instance => {
    const limiter = createConcurrencyLimiter(
        () => resolveMaxConcurrency(defaultOptions.maxConcurrency),
        () => resolveMaxQueueSize(defaultOptions.maxQueueSize),
        'Argon2 concurrency queue is full'
    )

    return {
        hash: async (passwd: string, options: Argon2HashOptions = {}) => {
            const merged = resolveHashOptions(defaultOptions, options)
            const salt = crypto.randomBytes(merged.saltLength)
            const derivedKey = await limiter.run(() =>
                derive('argon2id', {
                    message: passwd,
                    nonce: salt,
                    memory: merged.memoryCost,
                    passes: merged.timeCost,
                    parallelism: merged.parallelism,
                    tagLength: merged.hashLength
                })
            )

            return `$argon2id$v=19$m=${merged.memoryCost},t=${merged.timeCost},p=${merged.parallelism}$${toBase64NoPad(salt)}$${toBase64NoPad(derivedKey)}`
        },
        compare: async (passwd: string, hashedPasswd: string) => {
            const parsed = parseArgon2Phc(hashedPasswd)
            if (!parsed) return false

            const derivedKey = await limiter.run(() =>
                derive(parsed.algorithm, {
                    message: passwd,
                    nonce: parsed.salt,
                    memory: parsed.memory,
                    passes: parsed.passes,
                    parallelism: parsed.parallelism,
                    tagLength: parsed.hash.length
                })
            )

            return derivedKey.length === parsed.hash.length && crypto.timingSafeEqual(derivedKey, parsed.hash)
        },
        dummyCompare: async (passwd: string, options: Argon2HashOptions = {}) => {
            const merged = resolveHashOptions(defaultOptions, options)
            await limiter.run(() =>
                derive('argon2id', {
                    message: passwd,
                    nonce: Buffer.alloc(merged.saltLength),
                    memory: merged.memoryCost,
                    passes: merged.timeCost,
                    parallelism: merged.parallelism,
                    tagLength: merged.hashLength
                })
            )
            return false
        },
        isValidHash: (hashedPasswd: string) => parseArgon2Phc(hashedPasswd) !== null,
        needsRehash: (hashedPasswd: string, options: Argon2HashOptions = {}) => {
            const parsed = parseArgon2Phc(hashedPasswd)
            if (!parsed) return false

            const target = resolveHashOptions(defaultOptions, options)
            return (
                parsed.algorithm !== 'argon2id' ||
                parsed.memory !== target.memoryCost ||
                parsed.passes !== target.timeCost ||
                parsed.parallelism !== target.parallelism ||
                parsed.hash.length !== target.hashLength
            )
        }
    }
}

export const argon2 = useArgon2()
