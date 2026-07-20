import { db } from '@repo/index.repo'
import { omitDeepKeys, structuredReturn } from '@util/common.util'
import { repoErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'
import { AppScopes } from '@util/scope.util'

// 修改后 别忘记同步修改 app.service 里的 createApp 函数和 CreateAppParams 接口
export interface InsertAppParams {
    info: {
        name: string
        description: string
        iconURL?: string | null
        appURL: string
    }
    secret: string
    pairwise: boolean
    scopes: AppScopes[]
    callbackUrls?: string[]
    createdByUserId?: string | null
}

export const insertApp = async (params: InsertAppParams) => {
    logger.debug('repo/apps', 'Inserting app', { ...params, secret: '[REDACTED]' })

    try {
        const app = await db.app.create({
            data: {
                name: params.info.name,
                description: params.info.description,
                appIcon: params.info.iconURL ?? null,
                appUrl: params.info.appURL,
                secret: params.secret,
                pairwise: params.pairwise,
                scopes: params.scopes,
                createdByUserId: params.createdByUserId,
                callbackUrls: params.callbackUrls ?? []
            }
        })

        return structuredReturn(true, 200, 'App inserted successfully', app)
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error inserting app')
    }
}

export const readApp = async (appId: string) => {
    logger.debug('repo/apps', 'Reading app', { appId })

    try {
        const app = await db.app.findUnique({
            where: {
                id: appId,
                deletedAt: null
            }
        })
        if (!app) return structuredReturn(false, 404, 'App not found')

        return structuredReturn(true, 200, 'App found successfully', app)
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error reading app')
    }
}

export const readAppList = async (offset: number = 0, limit: number = 10) => {
    logger.debug('repo/apps', 'Reading app list', { offset, limit })
    try {
        const apps = await db.app.findMany({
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
        return repoErrorHandler(error, 'repo/apps', 'Error reading app list')
    }
}

export const readAppListByUser = async (userId: string, offset: number = 0, limit: number = 10) => {
    logger.debug('repo/apps', 'Reading app list by user ID', { userId, offset, limit })
    try {
        const apps = await db.app.findMany({
            where: {
                createdByUserId: userId,
                deletedAt: null
            },
            skip: offset,
            take: limit
        })
        if (apps.length < 1) return structuredReturn(true, 200, 'Empty app list', [])

        const safeApps = omitDeepKeys(apps, ['secret'])

        return structuredReturn(true, 200, 'Successfully read app list', safeApps)
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error reading app list by user ID')
    }
}

export const countAppListByUser = async (userId: string) => {
    logger.debug('repo/apps', 'Counting apps by user ID', { userId })

    try {
        const count = await db.app.count({
            where: {
                createdByUserId: userId,
                deletedAt: null
            }
        })

        return structuredReturn(true, 200, 'Successfully counted apps by user ID', { count })
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error counting apps by user ID')
    }
}

export type UpdateAppParams = Partial<
    Pick<InsertAppParams, 'secret' | 'scopes' | 'createdByUserId' | 'callbackUrls'> & {
        info?: Partial<InsertAppParams['info']>
    }
>

export const updateApp = async (id: string, patch: UpdateAppParams) => {
    logger.debug('repo/apps', 'Updating app', { id, patch: { ...patch, secret: '[REDACTED]' } })

    if (Object.keys(patch).length === 0) return structuredReturn(false, 400, 'No parameters provided')

    const dataToUpdate: Record<string, unknown> = {
        ...(patch.info && {
            name: patch.info.name,
            description: patch.info.description,
            appIcon: patch.info.iconURL,
            appUrl: patch.info.appURL
        }),
        ...(patch.secret !== undefined && { secret: patch.secret }),
        ...(patch.scopes !== undefined && { scopes: patch.scopes }),
        ...(patch.callbackUrls !== undefined && { callbackUrls: patch.callbackUrls }),
        ...(patch.createdByUserId !== undefined && { createdByUserId: patch.createdByUserId })
    }

    // 清理 undefined 值
    for (const key of Object.keys(dataToUpdate)) {
        if (dataToUpdate[key] === undefined) delete dataToUpdate[key]
    }

    try {
        const app = await db.app.update({
            where: {
                id,
                deletedAt: null
            },
            data: dataToUpdate
        })

        return structuredReturn(true, 200, 'App updated successfully', app)
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error updating app')
    }
}

export const deleteApp = async (identifier: 'id', value: string) => {
    logger.debug('repo/apps', 'Deleting app', { identifier, value })

    try {
        const deleteResult = await db.app.update({
            where: {
                id: value,
                deletedAt: null
            },
            data: {
                status: 'DELETED',
                deletedAt: new Date()
            }
        })

        if (!deleteResult) return structuredReturn(false, 500, 'Error deleting app')

        return structuredReturn(true, 200, 'App deleted successfully')
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error deleting app')
    }
}

export const isUserAuthorized = async (userId: string, appId: string) => {
    logger.debug('repo/apps', 'Checking if user is authorized for app', { userId, appId })
    try {
        const userAuth = await db.userAuthorizedApp.findUnique({
            where: {
                userId_appId: {
                    userId,
                    appId
                }
            }
        })

        return structuredReturn(true, 200, 'Authorization check completed', {
            authorized: !!userAuth
        })
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error checking user authorization for app')
    }
}

export const isProfileAuthorized = async (profileId: string, appId: string) => {
    logger.debug('repo/apps', 'Checking if profile is authorized for app', { profileId, appId })
    try {
        const profileAuth = await db.profileAuthorizedApp.findUnique({
            where: {
                profileId_appId: {
                    profileId,
                    appId
                }
            }
        })

        return structuredReturn(true, 200, 'Authorization check completed', {
            authorized: !!profileAuth
        })
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error checking profile authorization for app')
    }
}

export const insertUserAuthorization = async (userId: string, appId: string) => {
    logger.debug('repo/apps', 'Inserting user authorization for app', { userId, appId })
    try {
        await db.userAuthorizedApp.create({
            data: {
                userId,
                appId
            }
        })

        return structuredReturn(true, 200, 'User authorized for app successfully')
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error inserting user authorization for app')
    }
}

export const insertProfileAuthorization = async (profileId: string, appId: string) => {
    logger.debug('repo/apps', 'Inserting profile authorization for app', { profileId, appId })
    try {
        await db.profileAuthorizedApp.create({
            data: {
                profileId,
                appId
            }
        })

        return structuredReturn(true, 200, 'Profile authorized for app successfully')
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error inserting profile authorization for app')
    }
}

export const deleteUserAuthorizations = async (userId: string, appId: string) => {
    logger.debug('repo/apps', 'Deleting user authorizations for user', { userId, appId })
    try {
        await db.userAuthorizedApp.delete({
            where: {
                userId_appId: {
                    userId,
                    appId
                }
            }
        })

        return structuredReturn(true, 200, 'User authorizations deleted successfully')
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error deleting user authorizations for user')
    }
}

export const deleteProfileAuthorizations = async (profileId: string, appId: string) => {
    logger.debug('repo/apps', 'Deleting profile authorizations for profile', { profileId, appId })
    try {
        await db.profileAuthorizedApp.delete({
            where: {
                profileId_appId: {
                    profileId,
                    appId
                }
            }
        })

        return structuredReturn(true, 200, 'Profile authorizations deleted successfully')
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error deleting profile authorizations for profile')
    }
}
