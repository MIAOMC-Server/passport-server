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
    /** 最大同时执行的 Argon2 派生并发数，默认从 APP_ARGON2_MAX_CONCURRENCY 读取（默认 16） */
    maxConcurrency?: number
    /** 并发满载时允许排队等待的最大请求数，默认 128，超出快速失败以防积压 */
    maxQueueSize?: number
}

export interface Argon2Instance {
    hash: (passwd: string, options?: Argon2HashOptions) => Promise<string>
    compare: (passwd: string, hashedPasswd: string) => Promise<boolean>
    dummyCompare: (passwd: string, options?: Argon2HashOptions) => Promise<false>
}

const DEFAULT_ARGON2_OPTIONS: Required<Argon2HashOptions> = {
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
    saltLength: 16,
    hashLength: 32
}

const DEFAULT_MAX_CONCURRENCY = 16
const DEFAULT_MAX_QUEUE_SIZE = 128

// PHC 解析安全上限，防止异常/脏数据触发超大内存或 CPU 消耗
const MAX_PHC_MEMORY_COST = 262144 // 256 MiB
const MAX_PHC_TIME_COST = 20
const MAX_PHC_PARALLELISM = 16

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

    if (!Number.isSafeInteger(parallelism) || parallelism < 1) {
        throw new Error(`Invalid Argon2 parallelism: ${parallelism}`)
    }
    if (!Number.isSafeInteger(timeCost) || timeCost < 1) {
        throw new Error(`Invalid Argon2 timeCost: ${timeCost}`)
    }
    if (!Number.isSafeInteger(memoryCost) || memoryCost < 8 * parallelism) {
        throw new Error(`Invalid Argon2 memoryCost: ${memoryCost} (must be >= ${8 * parallelism})`)
    }
    if (!Number.isSafeInteger(saltLength) || saltLength < 8) {
        throw new Error(`Invalid Argon2 saltLength: ${saltLength}`)
    }
    if (!Number.isSafeInteger(hashLength) || hashLength < 4) {
        throw new Error(`Invalid Argon2 hashLength: ${hashLength}`)
    }

    return { memoryCost, timeCost, parallelism, saltLength, hashLength }
}

const toBase64NoPad = (buf: Buffer) => buf.toString('base64').replace(/=+$/, '')

const parsePhc = (phc: string) => {
    // 标准 PHC 格式：$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>（兼容省略 v=19 的情况）
    if (!phc.startsWith('$')) return null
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

    const paramMap: Record<string, number> = {}
    for (const pair of rawParams.split(',')) {
        const [k, v] = pair.split('=')
        if (!k || !v) return null
        const num = Number(v)
        if (!Number.isSafeInteger(num) || num <= 0) return null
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
        memory > MAX_PHC_MEMORY_COST ||
        passes > MAX_PHC_TIME_COST ||
        parallelism > MAX_PHC_PARALLELISM
    ) {
        return null
    }

    const salt = Buffer.from(rawSalt, 'base64')
    const hash = Buffer.from(rawHash, 'base64')
    if (salt.length < 8 || hash.length < 4) return null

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
            reject(new Error('Current runtime does not support node:crypto argon2 (requires Node.js >= 24.7.0 or Bun)'))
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

export const useArgon2 = (defaultOptions: Argon2InstanceOptions = {}): Argon2Instance => {
    let activeCount = 0
    const waitQueue: Array<() => void> = []

    const acquireSlot = async () => {
        const maxConcurrency = resolveMaxConcurrency(defaultOptions.maxConcurrency)
        const maxQueueSize = resolveMaxQueueSize(defaultOptions.maxQueueSize)

        if (activeCount < maxConcurrency) {
            activeCount++
            return
        }

        if (waitQueue.length >= maxQueueSize) {
            throw new Error('Argon2 concurrency queue is full')
        }

        await new Promise<void>((resolve) => {
            waitQueue.push(resolve)
        })
    }

    const releaseSlot = () => {
        const maxConcurrency = resolveMaxConcurrency(defaultOptions.maxConcurrency)
        if (waitQueue.length > 0 && activeCount <= maxConcurrency) {
            const next = waitQueue.shift()
            if (next) {
                next()
                return
            }
        }
        activeCount = Math.max(0, activeCount - 1)
    }

    const runWithLimit = async <T>(task: () => Promise<T>): Promise<T> => {
        await acquireSlot()
        try {
            return await task()
        } finally {
            releaseSlot()
        }
    }

    return {
        hash: async (passwd: string, options: Argon2HashOptions = {}) => {
            const merged = resolveHashOptions(defaultOptions, options)
            const salt = crypto.randomBytes(merged.saltLength)
            const derivedKey = await runWithLimit(() =>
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
            const parsed = parsePhc(hashedPasswd)
            if (!parsed) return false

            const derivedKey = await runWithLimit(() =>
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
            await runWithLimit(() =>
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
        }
    }
}

export const argon2 = useArgon2()
