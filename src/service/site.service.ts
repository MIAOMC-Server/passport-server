import { buildCacheKey } from '@passport-types/cache.type'
import { SiteOptions, SiteOptionValue } from '@passport-types/siteoptions.type'
import { cache } from '@repo/cache.repo'
import { deleteSiteOption, insertSiteOption, readSiteOption, updateSiteOption } from '@repo/siteoptions.repo'
import { structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

const cacheKeys = {
    siteOptions: (optionKey: string) => buildCacheKey('site.option', { optionKey })
}

export const createSiteOption = async <A extends SiteOptions>(optionKey: A, value: SiteOptionValue<A>) => {
    logger.debug('service/site', 'Creating site option', { optionKey, value })
    try {
        const insertResult = await insertSiteOption(optionKey, value)
        if (!insertResult.status || !insertResult.data)
            return structuredReturn(
                false,
                insertResult.code || 500,
                insertResult.message || 'Error creating site option'
            )

        // 创建成功后将选项缓存起来，永久有效（除非被更新或删除）
        await cache.insertCachePermanently(cacheKeys.siteOptions(optionKey), value as object)

        logger.debug('service/site', 'Site option created successfully', { optionKey, value })
        return structuredReturn(true, 200, 'Site option created successfully', {
            key: insertResult.data.key
        })
    } catch (error) {
        return serviceErrorHandler(error, 'service/site', 'Error creating site option')
    }
}

export const findSiteOption = async <A extends SiteOptions>(optionKey: A) => {
    logger.debug('service/site', 'Finding site option', { optionKey })
    try {
        // 首先尝试从缓存中读取
        const cachedValue = await cache.readCache<SiteOptionValue<A>>(cacheKeys.siteOptions(optionKey))

        if (cachedValue) {
            logger.debug('service/site', 'Site option found in cache', { optionKey, value: cachedValue })
            return structuredReturn(true, 200, 'Site option found successfully (cache)', cachedValue)
        }

        // 缓存未命中，尝试从数据库中读取
        const findResult = await readSiteOption(optionKey)
        if (!findResult.status || !findResult.data) {
            logger.warn('service/site', 'Site option not found', { optionKey })
            return findResult
        }

        // 将结果缓存起来，永久有效（除非被更新或删除）
        await cache.insertCachePermanently(cacheKeys.siteOptions(optionKey), findResult.data as object)

        logger.debug('service/site', 'Site option found successfully', { optionKey, value: findResult.data })
        return structuredReturn(true, 200, 'Site option found successfully', findResult.data as SiteOptionValue<A>)
    } catch (error) {
        return serviceErrorHandler(error, 'service/site', 'Error finding site option')
    }
}

export const removeSiteOption = async <A extends SiteOptions>(optionKey: A) => {
    logger.debug('service/site', 'Removing site option', { optionKey })
    try {
        const deleteResult = await deleteSiteOption(optionKey)
        if (!deleteResult.status) {
            logger.warn('service/site', 'Site option not found or already deleted', { optionKey })
            return deleteResult
        }

        // 删除成功后清除相关缓存
        await cache.removeCache(cacheKeys.siteOptions(optionKey))

        logger.debug('service/site', 'Site option removed successfully', { optionKey })
        return structuredReturn(true, 200, 'Site option removed successfully')
    } catch (error) {
        return serviceErrorHandler(error, 'service/site', 'Error removing site option')
    }
}

export const editSiteOption = async <A extends SiteOptions>(optionKey: A, value: SiteOptionValue<A>) => {
    logger.debug('service/site', 'Editing site option', { optionKey, value })
    try {
        // 先查找现有选项，如果不存在则直接创建
        const existingOptionResult = await findSiteOption(optionKey)

        if (!existingOptionResult.status || !existingOptionResult.data) {
            // 选项不存在，创建新选项
            logger.warn('service/site', 'Site option not found, creating new one', { optionKey })
            const createResult = await createSiteOption(optionKey, value)
            if (!createResult.status || !createResult.data)
                return structuredReturn(
                    false,
                    createResult.code || 500,
                    createResult.message || 'Error creating site option during update'
                )

            return structuredReturn(true, 200, 'Site option created successfully during update', { key: optionKey })
        }

        // 选项存在，执行更新
        const updateResult = await updateSiteOption(optionKey, value)
        if (!updateResult.status || !updateResult.data)
            return structuredReturn(
                false,
                updateResult.code || 500,
                updateResult.message || 'Error updating site option'
            )

        return structuredReturn(true, 200, 'Site option updated successfully', { key: optionKey })
    } catch (error) {
        return serviceErrorHandler(error, 'service/site', 'Error updating site option')
    }
}
