import { Pairwise } from '@generated/prisma/browser'
import { readApp } from '@repo/apps.repo'
import { cache } from '@repo/cache.repo'
import {
    insertPairwise,
    readPairwiseById,
    readPairwiseByProfileAndApp,
    readProfileByPairwiseId
} from '@repo/pairwise.repo'
import { readUser } from '@repo/user.repo'
import { generateHex, structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

const cacheKeys = {
    pairwiseIdentifier: (profileId: string, appId: string) => `pairwise:${profileId}:${appId}`
}

export const createPairwiseIdentifier = async (profileId: string, appId: string) => {
    logger.debug('service/pairwise', 'Creating pairwise identifier', { appId, profileId })

    const lockKey = `app:${appId}:profile:${profileId}:pairwise:lock:creating`

    try {
        const LockOperation = await cache.lock(lockKey, 60)
        if (!LockOperation)
            return structuredReturn(
                false,
                429,
                'Too many pairwise identifier creation attempts, please try again later'
            )

        const checkIfExistResult = await readPairwiseByProfileAndApp(profileId, appId)
        if (checkIfExistResult.status && checkIfExistResult.code !== 404)
            return structuredReturn(false, checkIfExistResult.code, checkIfExistResult.message)
        const readAppResult = await readApp('id', appId)
        if (!readAppResult.status || !readAppResult.data)
            return structuredReturn(false, readAppResult.code || 400, readAppResult.message || 'App not found')

        const needMask = readAppResult.data.options.pairwise?.mail_mask ?? true

        if (!needMask) {
            const pairwiseResult = await insertPairwise(profileId, appId)
            if (!pairwiseResult.status) return structuredReturn(false, pairwiseResult.code, pairwiseResult.message)

            // 写入缓存
            cache.insertCache(cacheKeys.pairwiseIdentifier(profileId, appId), pairwiseResult.data as Pairwise, 30 * 60)

            return structuredReturn(true, 200, 'Pairwise identifier created successfully', pairwiseResult.data)
        }

        if (needMask) {
            // 生成一个唯一的 mailMask，重试多次以避免潜在的冲突（虽然概率很低，但为了数据完整性需要处理这种情况）
            for (let attempt = 0; attempt < 32; attempt++) {
                const generateResult = generateHex(12)
                if (!generateResult.status || !generateResult.data)
                    return structuredReturn(false, 500, 'Error generating mail mask for pairwise identifier')

                const createResult = await insertPairwise(profileId, appId, generateResult.data)

                if (createResult.status) {
                    // 写入缓存
                    cache.insertCache(
                        cacheKeys.pairwiseIdentifier(profileId, appId),
                        createResult.data as Pairwise,
                        30 * 60
                    )

                    return structuredReturn(true, 200, 'Pairwise identifier created successfully', createResult.data)
                }

                // 如果不是唯一约束冲突导致的失败，直接返回错误；如果是唯一约束冲突但最终成功创建，则返回成功；如果是唯一约束冲突但未成功创建，则继续重试
                if (createResult.code !== 409) return structuredReturn(false, createResult.code, createResult.message)
            }
            logger.error(
                'service/pairwise',
                'Failed to create pairwise identifier with unique mail mask after multiple attempts',
                { appId, profileId }
            )
        }

        return structuredReturn(
            false,
            500,
            'Failed to create pairwise identifier with unique mail mask, please try again'
        )
    } catch (error) {
        return serviceErrorHandler(error, 'service/pairwise', 'Error creating pairwise identifier')
    } finally {
        await cache.unlock(lockKey)
    }
}

export const findPairwiseIdentifier = async (profileId: string, appId: string) => {
    logger.debug('service/pairwise', 'Finding pairwise identifier', { appId, profileId })

    try {
        // 从 cache 寻找
        const cacheKey = cacheKeys.pairwiseIdentifier(profileId, appId)
        const cacheResult = await cache.readCache<Pairwise>(cacheKey)
        if (cacheResult) return structuredReturn(true, 200, 'Pairwise identifier found in cache', cacheResult)

        // 如果没有 就从数据库寻找
        const findResult = await readPairwiseByProfileAndApp(profileId, appId)
        if (!findResult.status) return structuredReturn(false, findResult.code, findResult.message)
        // 如果 App 开启了 Pairwise 但是没有找到，说明可能 之前没有开启 Pairwise 所以尝试生成一个新的 Pairwise Identifier
        cache.insertCache(cacheKey, findResult.data as Pairwise, 30 * 60)

        return structuredReturn(true, 200, 'Pairwise identifier found successfully', findResult.data)
    } catch (error) {
        return serviceErrorHandler(error, 'service/pairwise', 'Error finding pairwise identifier')
    }
}

/**
 * 确保某 Profile 在某 App 下有可用的 Pairwise Identifier
 * - 如果 App 未开启 Pairwise，返回 undefined
 * - 如果已存在，返回现有的
 * - 如果不存在，自动创建一个新的
 */
export const ensurePairwiseIdentifier = async (profileId: string, appId: string) => {
    logger.debug('service/pairwise', 'Ensuring pairwise identifier exists', { appId, profileId })

    try {
        const cacheKey = cacheKeys.pairwiseIdentifier(profileId, appId)
        const cacheResult = await cache.readCache<Pairwise>(cacheKey)
        if (cacheResult) return structuredReturn(true, 200, 'Pairwise identifier found in cache', cacheResult)

        const readAppResult = await readApp('id', appId)
        if (!readAppResult.status || !readAppResult.data)
            return structuredReturn(false, readAppResult.code || 400, readAppResult.message || 'App not found')

        if (!readAppResult.data.options.pairwise?.enabled)
            return structuredReturn(true, 200, 'Pairwise not enabled for this app', undefined)

        // Pairwise 已开启，尝试查找或创建
        const findResult = await findPairwiseIdentifier(profileId, appId)
        if (findResult.status && findResult.data) return findResult

        // 未找到记录，自动创建
        const createResult = await createPairwiseIdentifier(profileId, appId)
        if (!createResult.status || !createResult.data)
            return structuredReturn(
                false,
                createResult.code || 500,
                createResult.message || 'Failed to create pairwise identifier for profile'
            )

        return createResult
    } catch (error) {
        return serviceErrorHandler(error, 'service/pairwise', 'Error ensuring pairwise identifier')
    }
}

export const findProfileByPairwiseIdentifier = async (pairwiseId: string) => {
    logger.debug('service/pairwise', 'Finding profile by pairwise identifier', { pairwiseId })

    try {
        const findResult = await readProfileByPairwiseId(pairwiseId)
        if (!findResult.status || !findResult.data) return structuredReturn(false, findResult.code, findResult.message)

        return structuredReturn(true, 200, 'Profile found for pairwise identifier', findResult.data)
    } catch (error) {
        return serviceErrorHandler(error, 'service/pairwise', 'Error finding profile by pairwise identifier')
    }
}

export const findRealEmailByPairwiseId = async (pairwiseId: string) => {
    logger.debug('service/pairwise', 'Finding real email by pairwise identifier', { pairwiseId })

    try {
        const pairwiseResult = await readPairwiseById(pairwiseId)
        if (!pairwiseResult.status || !pairwiseResult.data)
            return structuredReturn(false, pairwiseResult.code, pairwiseResult.message)

        const findProfileResult = await findProfileByPairwiseIdentifier(pairwiseId)
        if (!findProfileResult.status || !findProfileResult.data)
            return structuredReturn(false, findProfileResult.code, findProfileResult.message)

        const userFindResult = await readUser('id', findProfileResult.data.userId)
        if (!userFindResult.status || !userFindResult.data)
            return structuredReturn(false, userFindResult.code, userFindResult.message)

        return structuredReturn(true, 200, 'Real email found for pairwise identifier', {
            appId: pairwiseResult.data.appId,
            realEmail: userFindResult.data.email
        })
    } catch (error) {
        return serviceErrorHandler(error, 'service/pairwise', 'Error finding real email by pairwise identifier')
    }
}

export const isPairwiseBelongToApp = async (pairwiseId: string, appId: string) => {
    logger.debug('service/pairwise', 'Checking if pairwise belongs to app', { pairwiseId, appId })

    try {
        const pairwiseResult = await readPairwiseById(pairwiseId)
        if (!pairwiseResult.status || !pairwiseResult.data)
            return structuredReturn(false, pairwiseResult.code, pairwiseResult.message)

        return structuredReturn(true, 200, 'Pairwise ownership check completed', {
            belongsTo: pairwiseResult.data.appId === appId
        })
    } catch (error) {
        return serviceErrorHandler(error, 'service/pairwise', 'Error checking pairwise ownership')
    }
}
