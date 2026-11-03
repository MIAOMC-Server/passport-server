import { CacheRedisKey } from '@passport-types/cache.type'
import { cache } from '@repo/cache.repo'
import { structuredReturn } from '@util/common.util'
import { logger } from '@util/logger.util'

export const lockOperation = async (
    lockKey: CacheRedisKey<'lock'>,
    lockToken: string,
    timeoutSeconds: number,
    message?: string
) => {
    const lockResult = await cache.lock(lockKey, lockToken, timeoutSeconds)
    if (!lockResult) {
        logger.debug('util/lock', 'Failed to acquire lock', { lockKey, timeoutSeconds })
        return structuredReturn(
            false,
            429,
            message ||
                'Failed to acquire lock. The resource is currently being used by another process. Please try again later.'
        )
    }
    return structuredReturn(true, 200, 'Lock acquired successfully')
}

export const unlockOperation = async (lockKey: CacheRedisKey<'lock'>, lockToken: string) => {
    const unlockResult = await cache.unlock(lockKey, lockToken)
    if (!unlockResult) {
        logger.warn('util/lock', 'Failed to release lock, token may have expired or been claimed by another process', {
            lockKey
        })
        return structuredReturn(false, 500, 'Failed to release lock. Manual intervention may be required.', { lockKey })
    }
    return structuredReturn(true, 200, 'Lock released successfully', { lockKey, lockToken })
}
