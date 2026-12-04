import { CacheRedisKey } from '@passport-types/cache.type'
import { appConfig } from '@util/getConfig.util'
import { logger } from '@util/logger.util'
import Redis from 'ioredis'

const CACHE_SETTING = {
    host: appConfig('REDIS_HOST', 'string', 'localhost') as string,
    port: appConfig('REDIS_PORT', 'number', 6379) as number,
    db: appConfig('REDIS_DB', 'number', 0) as number,
    password: appConfig('REDIS_PASSWORD', 'string', '') as string,
    connectTimeout: 10000
}

const cacheInstance = new Redis(CACHE_SETTING)

cacheInstance.on('error', (err) => {
    logger.error('repo/redis', 'Redis Client Error', err.message)
})

class Cache {
    // Type-prefix encoding: stores values as "type:content" so _deserialize can restore the original type.
    // WARNING: increment() uses raw Redis INCR and does NOT go through _serialize/_deserialize.
    //          Do NOT mix insertCache/updateCache with increment() on the same key — the serialized
    //          format (e.g. "number:1") is not a valid integer for Redis INCR.
    private _serialize(value: string | number | Buffer | object | boolean): string | number | Buffer {
        if (Buffer.isBuffer(value)) return `buffer:${value.toString('base64')}`

        switch (typeof value) {
            case 'object':
                return Array.isArray(value) ? `array:${JSON.stringify(value)}` : `object:${JSON.stringify(value)}`
            case 'string':
                return `string:${value}`
            case 'number':
                return `number:${value}`
            case 'boolean':
                return `boolean:${value}`
            default:
                return String(value)
        }
    }

    private _deserialize(value: string): string | object | number | boolean | Buffer {
        const sepIndex = value.indexOf(':')

        if (sepIndex !== -1) {
            const type = value.substring(0, sepIndex)
            const content = value.substring(sepIndex + 1)

            switch (type) {
                case 'object':
                case 'array':
                    try {
                        return JSON.parse(content)
                    } catch {
                        return value
                    }
                case 'string':
                    return content
                case 'number':
                    return Number(content)
                case 'boolean':
                    return content === 'true'
                case 'buffer':
                    return Buffer.from(content, 'base64')
            }
        }

        switch (value) {
            case 'true':
                return true
            case 'false':
                return false
        }

        const num = Number(value)
        return isNaN(num) ? value : num
    }

    async insertCache(
        key: CacheRedisKey<'value'>,
        value: string | number | Buffer | object | boolean,
        expSeconds: number,
        notNull: boolean = false
    ): Promise<boolean> {
        try {
            const stringValue = this._serialize(value)
            if (notNull) {
                const result = await cacheInstance.set(key, stringValue, 'EX', expSeconds, 'NX')
                return result === 'OK'
            } else {
                const result = await cacheInstance.set(key, stringValue, 'EX', expSeconds)
                return result === 'OK'
            }
        } catch (err) {
            logger.error('repo/redis', `Failed to set cache key: ${key}`, err)
            return false
        }
    }

    async updateCache(
        key: CacheRedisKey<'value'>,
        value: string | number | Buffer | object | boolean,
        expSeconds: number
    ): Promise<boolean> {
        try {
            const stringValue = this._serialize(value)
            // Use 'XX' option to ensure the key exists before updating
            const result = await cacheInstance.set(key, stringValue, 'EX', expSeconds, 'XX')
            return result === 'OK'
        } catch (err) {
            logger.error('repo/redis', `Failed to update cache key: ${key}`, err)
            return false
        }
    }

    async checkKeyExpire(key: CacheRedisKey): Promise<number | null> {
        try {
            const ttl = await cacheInstance.ttl(key)
            return ttl >= 0 ? ttl : null
        } catch (err) {
            logger.error('repo/redis', `Failed to check expire for cache key: ${key}`, err)
            return null
        }
    }

    async isKeyExist(key: CacheRedisKey): Promise<boolean> {
        try {
            const exists = await cacheInstance.exists(key)
            return exists === 1
        } catch (err) {
            logger.error('repo/redis', `Failed to check existence of cache key: ${key}`, err)
            return false
        }
    }

    async readCache<T = string>(key: CacheRedisKey<'value'>): Promise<T | null> {
        try {
            const value = await cacheInstance.get(key)
            if (value === null) return null

            return this._deserialize(value) as unknown as T
        } catch (err) {
            logger.error('repo/redis', `Failed to read cache key: ${key}`, err)
            return null
        }
    }

    async resetExpire(key: CacheRedisKey, expSeconds: number): Promise<boolean> {
        try {
            const result = await cacheInstance.expire(key, expSeconds)
            return result === 1
        } catch (err) {
            logger.error('repo/redis', `Failed to reset expire for cache key: ${key}`, err)
            return false
        }
    }

    // Increment uses raw Redis INCR — bypasses _serialize/_deserialize.
    // Only use on keys that were created via this method (plain integer strings in Redis).
    // Never mix with insertCache/updateCache on the same key.
    async increment(key: CacheRedisKey<'counter'>, expireSeconds?: number): Promise<number> {
        try {
            if (expireSeconds) {
                // 原子操作：用 pipeline 同时做 INCR 和 EXPIRE
                const pipeline = cacheInstance.pipeline()
                pipeline.incr(key)
                pipeline.expire(key, expireSeconds)
                const results = await pipeline.exec()
                // results 格式：[[err, result_of_incr], [err, result_of_expire]]
                if (results && results[0] && !results[0][0]) {
                    return results[0][1] as number
                }
                return 0
            }
            return await cacheInstance.incr(key)
        } catch (err) {
            logger.error('repo/redis', `Failed to increment cache key: ${key}`, err)
            return 0
        }
    }

    async insertCachePermanently(
        key: CacheRedisKey<'value'>,
        value: string | number | Buffer | object | boolean
    ): Promise<boolean> {
        try {
            const stringValue = this._serialize(value)
            await cacheInstance.set(key, stringValue)
            return true
        } catch (err) {
            logger.error('repo/redis', `Failed to set permanent cache: ${key}`, err)
            return false
        }
    }

    // --- Redis Set Operations ---

    async setAdd(key: CacheRedisKey<'set'>, value: string | number, expSeconds?: number): Promise<boolean> {
        try {
            const stringValue = String(value)
            await cacheInstance.sadd(key, stringValue)
            if (expSeconds) {
                // SADD doesn't automatically set expiration unlike SET with EX, so we set it explicitly
                await cacheInstance.expire(key, expSeconds)
            }
            return true
        } catch (err) {
            logger.error('repo/redis', `Failed to add to set: ${key}`, err)
            return false
        }
    }

    async setRemove(key: CacheRedisKey<'set'>, value: string | number): Promise<boolean> {
        try {
            const stringValue = String(value)
            await cacheInstance.srem(key, stringValue)
            return true
        } catch (err) {
            logger.error('repo/redis', `Failed to remove from set: ${key}`, err)
            return false
        }
    }

    async setIsMember(key: CacheRedisKey<'set'>, value: string | number): Promise<boolean | number> {
        try {
            const result = await cacheInstance.sismember(key, String(value))
            return result === 1
        } catch (err) {
            logger.error('repo/redis', `Failed to check membership in set: ${key}`, err)
            return 500
        }
    }

    async setMembers(key: CacheRedisKey<'set'>): Promise<string[]> {
        try {
            return await cacheInstance.smembers(key)
        } catch (err) {
            logger.error('repo/redis', `Failed to get members from set: ${key}`, err)
            return []
        }
    }

    // --- End Redis Set Operations ---

    // --- Redis Sorted Set Operations ---

    async sortedSetAdd(key: CacheRedisKey<'zset'>, score: number, member: string): Promise<boolean> {
        try {
            await cacheInstance.zadd(key, score, member)
            return true
        } catch (err) {
            logger.error('repo/redis', `Failed to add member to sorted set: ${key}`, err)
            return false
        }
    }

    async sortedSetRangeByScore(
        key: CacheRedisKey<'zset'>,
        min: string | number,
        max: string | number,
        withScores: boolean = false
    ): Promise<string[]> {
        try {
            if (withScores) {
                return await cacheInstance.zrangebyscore(key, min, max, 'WITHSCORES')
            }

            return await cacheInstance.zrangebyscore(key, min, max)
        } catch (err) {
            logger.error('repo/redis', `Failed to read sorted set by score: ${key}`, err)
            return []
        }
    }

    async sortedSetRemoveByScore(
        key: CacheRedisKey<'zset'>,
        min: string | number,
        max: string | number
    ): Promise<number> {
        try {
            return await cacheInstance.zremrangebyscore(key, min, max)
        } catch (err) {
            logger.error('repo/redis', `Failed to remove sorted set members by score: ${key}`, err)
            return 0
        }
    }

    // --- End Redis Sorted Set Operations ---

    async removeCache(key: CacheRedisKey): Promise<boolean> {
        try {
            await cacheInstance.del(key)
            return true
        } catch (err) {
            logger.error('repo/redis', `Failed to remove cache key: ${key}`, err)
            return false
        }
    }

    async clearCache() {
        try {
            logger.warn('repo/redis', 'Clearing entire Redis DB!')
            await cacheInstance.flushdb()
        } catch (err) {
            logger.error('repo/redis', 'Failed to flush db', err)
        }
    }

    async lock(key: CacheRedisKey<'lock'>, lockToken: string, expSeconds: number): Promise<boolean> {
        try {
            const result = await cacheInstance.set(key, lockToken, 'EX', expSeconds, 'NX')
            return result === 'OK'
        } catch (err) {
            logger.error('repo/redis', `Failed to set lock: ${key}`, err)
            return false
        }
    }

    async unlock(key: CacheRedisKey<'lock'>, lockToken: string): Promise<boolean> {
        const script = `
            if redis.call("get", KEYS[1]) == ARGV[1] then
                return redis.call("del", KEYS[1])
            else
                return 0
            end
        `
        try {
            const result = await cacheInstance.eval(script, 1, key, lockToken)
            // eval 可能返回 1（删除成功）或 0（未匹配）
            return result === 1
        } catch (err) {
            logger.error('repo/redis', `Failed to release lock: ${key}`, err)
            return false
        }
    }

    async lockNonce(key: CacheRedisKey<'lock'>, expSeconds: number): Promise<boolean> {
        try {
            const result = await cacheInstance.set(key, 'locked', 'EX', expSeconds, 'NX')
            return result === 'OK'
        } catch (err) {
            logger.error('repo/redis', `Failed to lock nonce: ${key}`, err)
            return false
        }
    }
}

const cache = new Cache()

const handleExit = async () => {
    logger.info('repo/redis', 'Closing Redis connection...')
    await cacheInstance.quit()
}

process.on('beforeExit', async () => {
    await handleExit()
})

export { cache }
