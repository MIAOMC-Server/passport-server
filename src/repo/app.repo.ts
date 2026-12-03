import { AppStatus, SubjectType } from '@generated/prisma/enums'
import { AppWhereInput } from '@generated/prisma/models'
import { AppScope } from '@passport-types/appScopes.type'
import { db } from '@repo/index.repo'
import { omitDeepKeys, structuredReturn } from '@util/common.util'
import { repoErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

// 修改后 别忘记同步修改 app.service 里的 createApp 函数和 CreateAppParams 接口
export interface InsertAppParams {
    info: {
        name: string
        description: string
        iconURL?: string | null
        appURL: string
    }
    subjectType: SubjectType
    secret: string
    pairwise: boolean
    scopes: AppScope[]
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
                subjectType: params.subjectType,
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

export interface ReadAppListFilters {
    search?: string
    status?: AppStatus
    isInternal?: boolean
    createdByUserId?: string
    includeDeleted?: boolean
}

export const readAppList = async (offset: number = 0, limit: number = 20, filters?: ReadAppListFilters) => {
    logger.debug('repo/apps', 'Reading app list', { offset, limit, filters })
    try {
        const includeDeleted = filters?.includeDeleted || filters?.status === 'deleted'
        const where: AppWhereInput = {
            ...(includeDeleted ? {} : { deletedAt: null }),
            ...(filters?.status && { status: filters.status }),
            ...(filters?.isInternal !== undefined && { isInternal: filters.isInternal }),
            ...(filters?.createdByUserId && { createdByUserId: filters.createdByUserId }),
            ...(filters?.search && {
                name: { contains: filters.search, mode: 'insensitive' }
            })
        }

        const [total, apps] = await Promise.all([
            db.app.count({ where }),
            db.app.findMany({
                where,
                skip: offset,
                take: limit,
                orderBy: { createdAt: 'desc' },
                include: {
                    createdBy: {
                        select: {
                            id: true,
                            username: true,
                            email: true,
                            displayName: true
                        }
                    }
                }
            })
        ])

        const safeApps = apps.map((app) => omitDeepKeys(app, ['secret']))

        return structuredReturn(true, 200, 'Successfully read app list', {
            items: safeApps,
            total,
            offset,
            limit
        })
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
        status?: AppStatus
        isInternal?: boolean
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
        ...(patch.createdByUserId !== undefined && { createdByUserId: patch.createdByUserId }),
        ...(patch.status !== undefined && { status: patch.status }),
        ...(patch.isInternal !== undefined && { isInternal: patch.isInternal })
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
                status: 'deleted',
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
        await db.userAuthorizedApp.upsert({
            where: {
                userId_appId: {
                    userId,
                    appId
                }
            },
            create: {
                userId,
                appId
            },
            update: {}
        })

        return structuredReturn(true, 200, 'User authorized for app successfully')
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error inserting user authorization for app')
    }
}

export const insertProfileAuthorization = async (profileId: string, appId: string) => {
    logger.debug('repo/apps', 'Inserting profile authorization for app', { profileId, appId })
    try {
        await db.profileAuthorizedApp.upsert({
            where: {
                profileId_appId: { profileId, appId }
            },
            create: {
                profileId,
                appId
            },
            update: {}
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

export const readUserAuthorizedApps = async (userId: string) => {
    logger.debug('repo/user', 'Reading user authorized apps', { userId })
    try {
        const apps = await db.userAuthorizedApp.findMany({
            where: {
                userId,
                app: {
                    deletedAt: null // 过滤已软删除的 App
                }
            },
            include: {
                app: {
                    select: {
                        id: true,
                        name: true,
                        description: true,
                        appIcon: true,
                        appUrl: true
                    }
                }
            }
        })
        return structuredReturn(true, 200, 'User authorized apps retrieved successfully', apps)
    } catch (error) {
        return repoErrorHandler(error, 'repo/user', 'Error when reading user authorized apps')
    }
}

export const readProfileAuthorizedAppsList = async (profileId: string) => {
    logger.debug('repo/apps', 'Listing apps that profile authorized', { profileId })

    try {
        const result = await db.profileAuthorizedApp.findMany({
            where: {
                profileId,
                app: {
                    deletedAt: null // 过滤已软删除的 App
                }
            },
            include: {
                app: {
                    select: {
                        id: true,
                        name: true,
                        description: true,
                        appIcon: true,
                        appUrl: true
                    }
                }
            }
        })

        return structuredReturn(true, 200, 'Profile authorizations listing successfully', result)
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error listing apps that profile authorized')
    }
}

export const batchReadProfileAuthorizedAppsList = async (profileId: string[]) => {
    logger.debug('repo/apps', 'Listing apps that profile authorized', { profileId })

    try {
        const result = await db.profileAuthorizedApp.findMany({
            where: {
                profileId: {
                    in: profileId
                },
                app: {
                    deletedAt: null // 过滤已软删除的 App
                }
            },
            include: {
                app: {
                    select: {
                        id: true,
                        name: true,
                        description: true,
                        appIcon: true,
                        appUrl: true
                    }
                }
            }
        })

        return structuredReturn(true, 200, 'Profile authorizations listing successfully', result)
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error listing apps that profile authorized')
    }
}

// BatchDelete
// Profile Operations

type ProfileAuthorizedAppBatchDeleteParams =
    | [userId: string, deleteType: 'delAll']
    | [userId: string, deleteType: 'delMany', appIds: [string, ...string[]]]

export const batchDeleteProfileAuthorizedAppsByUser = async (
    ...[userId, deleteType, appIds]: ProfileAuthorizedAppBatchDeleteParams
) => {
    logger.debug('repo/apps', 'Batch deleting authorized apps by user', { userId, deleteType, appIds })

    if (deleteType === 'delMany' && (!appIds || appIds.length === 0))
        return structuredReturn(false, 400, 'App IDs must be provided for delMany type')

    const whereField = deleteType === 'delMany' ? { appId: { in: appIds } } : {}

    try {
        const deleteResult = await db.profileAuthorizedApp.deleteMany({
            where: {
                profile: { userId, deletedAt: null },
                ...whereField
            }
        })

        logger.debug('repo/apps', 'Authorized apps batch deleted successfully', { deleteResult })
        return structuredReturn(true, 200, 'Authorized apps batch deleted successfully')
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error batch deleting authorized apps by user')
    }
}

export const areProfilesAuthorized = async (profileIds: string[], appId: string) => {
    logger.debug('repo/apps', 'Checking batch profiles authorization for app', { count: profileIds.length, appId })

    if (profileIds.length === 0) {
        return structuredReturn(true, 200, 'Batch authorization check completed', {
            authorizedProfileIds: [] as string[]
        })
    }

    try {
        const authorizedRecords = await db.profileAuthorizedApp.findMany({
            where: {
                appId,
                profileId: { in: profileIds }
            },
            select: { profileId: true }
        })

        return structuredReturn(true, 200, 'Batch authorization check completed', {
            authorizedProfileIds: authorizedRecords.map((item) => item.profileId)
        })
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error checking batch profile authorization for app')
    }
}

// User
type BatchDeleteParams =
    | [userId: string, deleteType: 'delAll']
    | [userId: string, deleteType: 'delMany', appIds: [string, ...string[]]]

export const batchDeleteUserAuthorizedApps = async (...[userId, deleteType, appIds]: BatchDeleteParams) => {
    logger.debug('repo/apps', 'Batch deleting user authorized apps', { userId, appIds })

    if (deleteType === 'delMany' && appIds.length === 0)
        return structuredReturn(false, 400, 'No app IDs provided for batch deletion')

    const whereField = deleteType === 'delMany' ? { appId: { in: appIds } } : {}

    try {
        const deleteResult = await db.userAuthorizedApp.deleteMany({
            where: {
                userId,
                ...whereField
            }
        })
        logger.debug('repo/apps', 'User authorized apps batch deleted successfully', { deleteResult })
        return structuredReturn(true, 200, 'User authorized apps batch deleted successfully')
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error when batch deleting user authorized apps')
    }
}

export const batchDeleteConsentsByApp = async (subjectType: SubjectType, appId: string) => {
    logger.debug('repo/apps', 'Batch deleting consents by app', { appId })

    try {
        switch (subjectType) {
            case 'user': {
                const deleteResult = await db.userAuthorizedApp.deleteMany({
                    where: {
                        appId
                    }
                })
                logger.debug('repo/apps', 'User consents batch deleted successfully', { deleteResult })
                return structuredReturn(true, 200, 'User consents batch deleted successfully', {
                    deleted: deleteResult.count
                })
            }
            case 'profile': {
                const deleteResult = await db.profileAuthorizedApp.deleteMany({
                    where: {
                        appId
                    }
                })
                logger.debug('repo/apps', 'Profile consents batch deleted successfully', { deleteResult })
                return structuredReturn(true, 200, 'Profile consents batch deleted successfully', {
                    deleted: deleteResult.count
                })
            }
            default:
                return structuredReturn(false, 400, 'Invalid subject type')
        }
    } catch (error) {
        return repoErrorHandler(error, 'repo/apps', 'Error when batch deleting consents by app')
    }
}
