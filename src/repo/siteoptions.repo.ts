import { SiteOptions, SiteOptionValue } from '@passport-types/siteoptions.type'
import { db } from '@repo/index.repo'
import { structuredReturn } from '@util/common.util'
import { repoErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const insertSiteOption = async <A extends SiteOptions>(option: A, value: SiteOptionValue<A>) => {
    logger.debug('repo/siteoptions', 'Creating site option', { option, value })

    try {
        const createResult = await db.siteOptions.create({
            data: {
                key: option,
                value: JSON.stringify(value)
            }
        })

        logger.debug('repo/siteoptions', 'Site option created successfully', { key: createResult.key })
        return structuredReturn(true, 200, 'Site option created successfully', { key: createResult.key })
    } catch (error) {
        return repoErrorHandler(error, 'repo/siteoptions', 'Error creating site option')
    }
}

export const updateSiteOption = async <A extends SiteOptions>(option: A, value: SiteOptionValue<A>) => {
    logger.debug('repo/siteoptions', 'Updating site option', { option, value })

    try {
        const updateResult = await db.siteOptions.upsert({
            where: { key: option },
            update: { value: JSON.stringify(value) },
            create: { key: option, value: JSON.stringify(value) }
        })

        logger.debug('repo/siteoptions', 'Site option updated successfully', { id: updateResult.key })
        return structuredReturn(true, 200, 'Site option updated successfully', { id: updateResult.key })
    } catch (error) {
        return repoErrorHandler(error, 'repo/siteoptions', 'Error updating site option')
    }
}

export const readSiteOption = async <A extends SiteOptions>(option: A) => {
    logger.debug('repo/siteoptions', 'Reading site option', { option })

    try {
        const optionData = await db.siteOptions.findUnique({ where: { key: option } })

        if (!optionData) return structuredReturn(true, 404, 'Site option not found')

        const parsedValue = JSON.parse(optionData.value) as SiteOptionValue<A>
        logger.debug('repo/siteoptions', 'Site option read successfully', { option, value: parsedValue })
        return structuredReturn(true, 200, 'Site option read successfully', parsedValue)
    } catch (error) {
        return repoErrorHandler(error, 'repo/siteoptions', 'Error reading site option')
    }
}

export const deleteSiteOption = async <A extends SiteOptions>(option: A) => {
    logger.debug('repo/siteoptions', 'Deleting site option', { option })

    try {
        const deleteResult = await db.siteOptions.delete({ where: { key: option } })

        logger.debug('repo/siteoptions', 'Site option deleted successfully', { id: deleteResult.key })
        return structuredReturn(true, 200, 'Site option deleted successfully', { id: deleteResult.key })
    } catch (error) {
        return repoErrorHandler(error, 'repo/siteoptions', 'Error deleting site option')
    }
}

export const readAllSiteOptions = async () => {
    logger.debug('repo/siteoptions', 'Reading all site options')

    try {
        const records = await db.siteOptions.findMany({
            orderBy: { key: 'asc' }
        })

        const parsed: Record<string, unknown> = {}
        for (const record of records) {
            try {
                parsed[record.key] = JSON.parse(record.value)
            } catch {
                parsed[record.key] = record.value
            }
        }

        return structuredReturn(true, 200, 'All site options read successfully', parsed)
    } catch (error) {
        return repoErrorHandler(error, 'repo/siteoptions', 'Error reading all site options')
    }
}
