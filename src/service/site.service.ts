import { AuditValue } from '@passport-types/audit.type'
import { buildCacheKey } from '@passport-types/cache.type'
import {
    PUBLIC_SITE_OPTION_KEYS,
    PublicSiteConfigs,
    PublicSiteOptionKey,
    SITE_OPTION_DEFAULTS,
    SITE_OPTION_KEYS,
    SiteOptions,
    SiteOptionValue
} from '@passport-types/siteoptions.type'
import { cache } from '@repo/cache.repo'
import {
    deleteSiteOption,
    insertSiteOption,
    readAllSiteOptions,
    readSiteOption,
    updateSiteOption
} from '@repo/siteoptions.repo'
import { AuditService } from '@service/audit.service'
import { structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

const PUBLIC_SITE_CONFIGS_CACHE_TTL_SECONDS = 300
const PUBLIC_SITE_OPTION_KEY_SET = new Set<string>(PUBLIC_SITE_OPTION_KEYS)

const cacheKeys = {
    siteOptions: (optionKey: string) => buildCacheKey('site.option', { optionKey }),
    publicConfigs: () => buildCacheKey('site.publicConfigs', {})
}

const invalidatePublicSiteConfigsCache = async (optionKey: SiteOptions) => {
    if (!PUBLIC_SITE_OPTION_KEY_SET.has(optionKey)) return
    const removed = await cache.removeCache(cacheKeys.publicConfigs())
    if (!removed) {
        logger.warn('service/site', 'Failed to invalidate public site configs cache', { optionKey })
    }
}

export const createSiteOption = async <A extends SiteOptions>(optionKey: A, value: SiteOptionValue<A>) => {
    logger.debug('service/site', 'Creating site option', { optionKey, value })
    try {
        const insertResult = await insertSiteOption(optionKey, value)
        if (!insertResult.status || !insertResult.data) {
            const errorReason = insertResult.message || 'Error creating site option'
            AuditService.recordAudit({
                action: 'system.site.options.create.failed',
                details: { optionName: optionKey, errorReason }
            })
            return structuredReturn(false, insertResult.code || 500, errorReason)
        }

        // 创建成功后将选项缓存起来，永久有效（除非被更新或删除）
        await cache.insertCachePermanently(cacheKeys.siteOptions(optionKey), value)
        await invalidatePublicSiteConfigsCache(optionKey)

        AuditService.recordAudit({
            action: 'system.site.options.create.success',
            details: {
                optionName: optionKey,
                value: JSON.stringify(value)
            }
        })

        logger.debug('service/site', 'Site option created successfully', { optionKey, value })
        return structuredReturn(true, 200, 'Site option created successfully', {
            key: insertResult.data.key
        })
    } catch (error) {
        AuditService.recordAudit({
            action: 'system.site.options.create.failed',
            details: {
                optionName: optionKey,
                errorReason: error instanceof Error ? error.message : 'Unknown error'
            }
        })
        return serviceErrorHandler(error, 'service/site', 'Error creating site option')
    }
}

export const findSiteOption = async <A extends SiteOptions>(optionKey: A) => {
    logger.debug('service/site', 'Finding site option', { optionKey })
    try {
        // 首先尝试从缓存中读取
        const cachedValue = await cache.readCache<SiteOptionValue<A>>(cacheKeys.siteOptions(optionKey))

        if (cachedValue !== null) {
            logger.debug('service/site', 'Site option found in cache', { optionKey, value: cachedValue })
            return structuredReturn(true, 200, 'Site option found successfully (cache)', cachedValue)
        }

        // 缓存未命中，尝试从数据库中读取
        const findResult = await readSiteOption(optionKey)
        if (
            !findResult.status ||
            findResult.code === 404 ||
            findResult.data === undefined ||
            findResult.data === null
        ) {
            logger.warn('service/site', 'Site option not found', { optionKey })
            return findResult
        }

        // 将结果缓存起来，永久有效（除非被更新或删除）
        await cache.insertCachePermanently(cacheKeys.siteOptions(optionKey), findResult.data)

        logger.debug('service/site', 'Site option found successfully', { optionKey, value: findResult.data })
        return structuredReturn(true, 200, 'Site option found successfully', findResult.data as SiteOptionValue<A>)
    } catch (error) {
        return serviceErrorHandler(error, 'service/site', 'Error finding site option')
    }
}

export const findAllSiteOptions = async () => {
    logger.debug('service/site', 'Finding all site options')
    try {
        const readResult = await readAllSiteOptions()
        if (!readResult.status || !readResult.data) {
            return structuredReturn(false, readResult.code || 500, readResult.message || 'Error reading site options')
        }

        const stored = readResult.data
        const options = SITE_OPTION_KEYS.map((key) => {
            const hasStoredValue = Object.prototype.hasOwnProperty.call(stored, key)
            return {
                key,
                value: hasStoredValue ? stored[key] : SITE_OPTION_DEFAULTS[key],
                defaultValue: SITE_OPTION_DEFAULTS[key],
                isDefault: !hasStoredValue
            }
        })

        return structuredReturn(true, 200, 'Site options retrieved successfully', options)
    } catch (error) {
        return serviceErrorHandler(error, 'service/site', 'Error finding all site options')
    }
}

export const findPublicSiteConfigs = async () => {
    logger.debug('service/site', 'Finding public site configs')
    try {
        const cached = await cache.readCache<PublicSiteConfigs>(cacheKeys.publicConfigs())
        if (cached !== null) {
            logger.debug('service/site', 'Public site configs found in cache')
            return structuredReturn(true, 200, 'Public site configs retrieved successfully (cache)', cached)
        }

        const readResult = await readAllSiteOptions()
        if (!readResult.status || !readResult.data) {
            return structuredReturn(
                false,
                readResult.code || 500,
                readResult.message || 'Error reading public site configs'
            )
        }

        const stored = readResult.data
        const pickValue = <K extends PublicSiteOptionKey>(key: K): SiteOptionValue<K> => {
            const fallback = SITE_OPTION_DEFAULTS[key]
            if (!Object.prototype.hasOwnProperty.call(stored, key)) return fallback
            const raw = stored[key]
            return typeof raw === typeof fallback ? (raw as SiteOptionValue<K>) : fallback
        }

        const configs: PublicSiteConfigs = {
            brand: {
                title: pickValue('site.brand.title'),
                description: pickValue('site.brand.description'),
                logoUrl: pickValue('site.brand.logoUrl'),
                announcement: pickValue('site.brand.announcement')
            },
            landing: {
                heroSubtitle: pickValue('site.landing.heroSubtitle'),
                heroTitle: pickValue('site.landing.heroTitle'),
                heroDescription: pickValue('site.landing.heroDescription')
            },
            account: {
                allowRegistrationDirectly: pickValue('site.account.allowRegistrationDirectly')
            }
        }

        await cache.insertCache(cacheKeys.publicConfigs(), configs, PUBLIC_SITE_CONFIGS_CACHE_TTL_SECONDS)

        return structuredReturn(true, 200, 'Public site configs retrieved successfully', configs)
    } catch (error) {
        return serviceErrorHandler(error, 'service/site', 'Error finding public site configs')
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
        await invalidatePublicSiteConfigsCache(optionKey)

        logger.debug('service/site', 'Site option removed successfully', { optionKey })
        return structuredReturn(true, 200, 'Site option removed successfully')
    } catch (error) {
        return serviceErrorHandler(error, 'service/site', 'Error removing site option')
    }
}

export const editSiteOption = async <A extends SiteOptions>(optionKey: A, value: SiteOptionValue<A>) => {
    logger.debug('service/site', 'Editing site option', { optionKey, value })
    try {
        // 直接读库获取旧值（不经缓存）。读库失败必须中止：不能把故障误判成“选项不存在”再去 create
        const formerResult = await readSiteOption(optionKey)
        if (!formerResult.status) {
            const errorReason = formerResult.message || 'Error reading site option before update'
            AuditService.recordAudit({
                action: 'system.site.options.update.failed',
                details: { errorReason }
            })
            return structuredReturn(false, formerResult.code || 500, errorReason)
        }
        const formerValue = formerResult.code === 404 ? null : ((formerResult.data as AuditValue | undefined) ?? null)

        // updateSiteOption 内部是 upsert：选项不存在时自动创建，并发首次写入也不会触发主键冲突
        const updateResult = await updateSiteOption(optionKey, value)
        if (!updateResult.status || !updateResult.data) {
            const errorReason = updateResult.message || 'Error updating site option'
            AuditService.recordAudit({
                action: 'system.site.options.update.failed',
                details: { errorReason }
            })
            return structuredReturn(false, updateResult.code || 500, errorReason)
        }

        // 同步刷新永久缓存；刷新失败时退而删除缓存，避免旧值永久滞留
        const cacheKey = cacheKeys.siteOptions(optionKey)
        const cacheRefreshed = await cache.insertCachePermanently(cacheKey, value)
        if (!cacheRefreshed) {
            const cacheRemoved = await cache.removeCache(cacheKey)
            if (!cacheRemoved)
                logger.error(
                    'service/site',
                    'Failed to refresh or invalidate site option cache, stale value may remain',
                    {
                        optionKey
                    }
                )
        }
        await invalidatePublicSiteConfigsCache(optionKey)

        AuditService.recordAudit({
            action: 'system.site.options.update.success',
            details: {
                changes: {
                    [optionKey]: {
                        former: formerValue,
                        current: value as AuditValue
                    }
                }
            }
        })

        return structuredReturn(true, 200, 'Site option updated successfully', { key: optionKey, value })
    } catch (error) {
        AuditService.recordAudit({
            action: 'system.site.options.update.failed',
            details: { errorReason: error instanceof Error ? error.message : 'Unknown error' }
        })
        return serviceErrorHandler(error, 'service/site', 'Error updating site option')
    }
}
