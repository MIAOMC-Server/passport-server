import { db } from '@repo/index.repo'
import { omitDeepKeys, structuredReturn } from '@util/common.util'
import { logger } from '@util/logger.util'

export interface InsertAppParams {
    appName: string
    appDescription: string
    appIconURL: string
    secret: string
    createdByUserId?: string
    appURL?: string
}

export interface UpdateAppParams {
    appName?: string
    appDescription?: string | null
    appIconURL?: string | null
    secret?: string
    createdByUserId?: string
    appURL?: string | null
}
export const insertApp = async (params: InsertAppParams) => {
    logger.debug('repo/apps', 'Inserting app', { ...params })

    try {
        const app = await db.apps.create({
            data: {
                name: params.appName,
                description: params.appDescription,
                appIconURL: params.appIconURL,
                createdByUserId: params.createdByUserId || 'system',
                appURL: params.appURL,
                secret: params.secret
            }
        })

        return structuredReturn(true, 200, 'App inserted successfully', app)
    } catch (error) {
        logger.error('repo/apps', 'Error inserting app', error)
        return structuredReturn(false, 500, 'Error inserting app')
    }
}

export const readApp = async (identifier: 'id' | 'name', value: string) => {
    logger.debug('repo/apps', 'Reading app', { identifier, value })

    const whereField = { [identifier]: value, deletedAt: null }
    try {
        const app = await db.apps.findFirst({
            where: {
                ...whereField
            }
        })
        if (!app) return structuredReturn(false, 404, 'App not found')

        return structuredReturn(true, 200, 'App found successfully', app)
    } catch (error) {
        logger.error('repo/apps', 'Error reading app', error)
        return structuredReturn(false, 500, 'Error reading app')
    }
}

export const readAppList = async (offset: number = 0, limit: number = 10) => {
    logger.debug('repo/apps', 'Reading app list', { offset, limit })
    try {
        const apps = await db.apps.findMany({
            where: {
                deletedAt: null
            },
            skip: offset,
            take: limit
        })
        if (apps.length < 1) return structuredReturn(true, 200, 'Empty app list', [])

        const safeApps = omitDeepKeys(apps, ['secret'])

        return structuredReturn(true, 200, 'Successfully read app list', safeApps)
    } catch (error) {
        logger.error('repo/apps', 'Error reading app list', error)
        return structuredReturn(false, 500, 'Error reading app list')
    }
}

export const updateApp = async (id: string, params: UpdateAppParams) => {
    logger.debug('repo/apps', 'Updating app', { id, ...params })

    if (Object.keys(params).length === 0) return structuredReturn(false, 400, 'No parameters provided')

    try {
        const existingApp = await db.apps.findUnique({
            where: {
                id
            }
        })

        if (!existingApp || existingApp.deletedAt) return structuredReturn(false, 404, 'App not found')

        const app = await db.apps.update({
            where: {
                id
            },
            data: {
                ...params
            }
        })

        return structuredReturn(true, 200, 'App updated successfully', app)
    } catch (error) {
        logger.error('repo/apps', 'Error updating app', error)
        return structuredReturn(false, 500, 'Error updating app')
    }
}

export const deleteApp = async (identifier: 'id', value: string) => {
    logger.debug('repo/apps', 'Deleting app', { identifier, value })

    try {
        const existingApp = await db.apps.findUnique({
            where: {
                id: value
            }
        })

        if (!existingApp || existingApp.deletedAt) return structuredReturn(false, 404, 'App not found')

        const deleteResult = await db.apps.update({
            where: {
                id: value,
                deletedAt: null
            },
            data: {
                deletedAt: new Date()
            }
        })

        if (!deleteResult) return structuredReturn(false, 500, 'Error deleting app')

        return structuredReturn(true, 200, 'App deleted successfully')
    } catch (error) {
        logger.error('repo/apps', 'Error deleting app', error)
        return structuredReturn(false, 500, 'Error deleting app')
    }
}

export const isUserAuthorized = async (userId: string, appId: string) => {
    logger.debug('repo/apps', 'Checking if user is authorized for app', { userId, appId })
    try {
        const userAuth = await db.userAuthorizedApp.findFirst({
            where: {
                userId,
                appId,
                deletedAt: null
            },
            select: {
                id: true
            }
        })

        return structuredReturn(true, 200, 'Authorization check completed', {
            authorized: !!userAuth
        })
    } catch (error) {
        logger.error('repo/apps', 'Error checking user authorization for app', error)
        return structuredReturn(false, 500, 'Error checking user authorization for app')
    }
}
