import { UserGlobalRole } from '@generated/prisma/enums'
import { buildCacheKey } from '@passport-types/cache.type'
import { countAppListByUser } from '@repo/app.repo'
import {
    createApp,
    CreateAppParams,
    findApp,
    isAppBelongToUser,
    removeApp,
    transferAppOwnership
} from '@service/app.service'
import { AuditService } from '@service/audit.service'
import { verifyPasswd } from '@service/auth.service'
import { sendOTPEmail, verifyOTP } from '@service/mailer.service'
import { SessionData } from '@service/session.service'
import { findUser } from '@service/user.service'
import { structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { lockOperation, unlockOperation } from '@util/lock.util'
import { logger } from '@util/logger.util'
import { randomUUID } from 'crypto'

export const processAppCreate = async (sessionData: SessionData, appData: CreateAppParams) => {
    logger.debug('processor/app', 'Processing app creation', { userId: sessionData.userId, appData })

    if (!sessionData.isPrimary) {
        AuditService.recordAudit({
            action: 'user.app.create.failed',
            details: { userId: sessionData.userId, errorReason: 'Only primary accounts can create apps' },
            userId: sessionData.userId
        })
        return structuredReturn(false, 403, 'Only primary accounts can create apps')
    }

    try {
        const findUserResult = await findUser('id', sessionData.userId)
        if (!findUserResult.status || !findUserResult.data) {
            AuditService.recordAudit({
                action: 'user.app.create.failed',
                details: {
                    userId: sessionData.userId,
                    errorReason: findUserResult.message || 'User not found'
                },
                userId: sessionData.userId
            })
            return structuredReturn(false, findUserResult.code, findUserResult.message)
        }
        const userData = findUserResult.data

        if (userData.globalRole === 'member') {
            AuditService.recordAudit({
                action: 'user.app.create.failed',
                details: {
                    userId: sessionData.userId,
                    errorReason: 'Your account does not have permission to create apps'
                },
                userId: sessionData.userId
            })
            return structuredReturn(false, 403, 'Your account does not have permission to create apps')
        }

        const countExistingAppsResult = await countAppListByUser(sessionData.userId)
        if (!countExistingAppsResult.status || !countExistingAppsResult.data) {
            AuditService.recordAudit({
                action: 'user.app.create.failed',
                details: {
                    userId: sessionData.userId,
                    errorReason: countExistingAppsResult.message || 'Failed to count existing apps'
                },
                userId: sessionData.userId
            })
            return structuredReturn(false, countExistingAppsResult.code, countExistingAppsResult.message)
        }

        if (countExistingAppsResult.data.count >= 5) {
            AuditService.recordAudit({
                action: 'user.app.create.failed',
                details: {
                    userId: sessionData.userId,
                    errorReason:
                        'You have reached the maximum number of apps you can create. Please delete existing apps before creating new ones.'
                },
                userId: sessionData.userId
            })
            return structuredReturn(
                false,
                403,
                'You have reached the maximum number of apps you can create. Please delete existing apps before creating new ones.'
            )
        }

        const createAppResult = await createApp(appData, sessionData.userId)
        if (!createAppResult.status || !createAppResult.data)
            return structuredReturn(false, createAppResult.code, createAppResult.message)

        const { appId, secret } = createAppResult.data
        return structuredReturn(true, 200, 'App created successfully', { appId, secret })
    } catch (error) {
        AuditService.recordAudit({
            action: 'user.app.create.failed',
            details: {
                userId: sessionData.userId,
                errorReason: error instanceof Error ? error.message : 'Unknown error'
            },
            userId: sessionData.userId
        })
        return serviceErrorHandler(error, 'processor/app', 'Error processing app creation')
    }
}

export const processAppTransfer = async (
    sessionData: SessionData,
    appId: string,
    target: { type: 'email' | 'userId'; value: string },
    password: string
) => {
    logger.debug('processor/app', 'Processing app transfer', { userId: sessionData.userId, appId, target })

    const lockKey = buildCacheKey('app.transfer.lock', { appId })
    const lockToken = randomUUID()
    const lockResult = await lockOperation(lockKey, lockToken, 30, 'App transfer is already in progress.')
    if (!lockResult.status) return lockResult

    try {
        const isAppBelongToUserResult = await isAppBelongToUser(appId, sessionData.userId)
        if (!isAppBelongToUserResult.status || !isAppBelongToUserResult.data?.isBelongToUser)
            return structuredReturn(
                false,
                isAppBelongToUserResult.code || 403,
                isAppBelongToUserResult.message || 'You do not have permission to transfer this app'
            )

        let targetUserId: string | null = null
        let targetUserData: { globalRole: string } | null = null

        if (target.type === 'email') {
            const findUserResult = await findUser('email', target.value)
            if (!findUserResult.status || !findUserResult.data)
                return structuredReturn(
                    false,
                    findUserResult.code || 404,
                    findUserResult.message || 'Target user not found with the provided email'
                )
            targetUserId = findUserResult.data.id
            targetUserData = findUserResult.data
        } else {
            const findUserResult = await findUser('id', target.value)
            if (!findUserResult.status || !findUserResult.data)
                return structuredReturn(
                    false,
                    findUserResult.code || 404,
                    findUserResult.message || 'Target user not found with the provided user ID'
                )
            targetUserId = findUserResult.data.id
            targetUserData = findUserResult.data
        }

        if (!targetUserData) return structuredReturn(false, 404, 'Target user not found')
        if (targetUserData.globalRole === UserGlobalRole.member)
            return structuredReturn(false, 403, 'Target user does not have permission to own apps')

        // 验证密码
        const verifyPasswdResult = await verifyPasswd('id', sessionData.userId, password)
        if (!verifyPasswdResult.status || !verifyPasswdResult.data)
            return structuredReturn(
                false,
                verifyPasswdResult.code || 400,
                verifyPasswdResult.message || 'Invalid password'
            )

        // 执行转移
        const transferResult = await transferAppOwnership(appId, targetUserId)
        if (!transferResult.status || !transferResult.data)
            return structuredReturn(
                false,
                transferResult.code || 500,
                transferResult.message || 'Failed to transfer app ownership'
            )

        return structuredReturn(true, 200, 'App ownership transferred successfully')
    } catch (error) {
        return serviceErrorHandler(error, 'processor/app', 'Error processing app transfer')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

export const processAppDelete = async (sessionData: SessionData, appId: string, OTP?: string) => {
    logger.debug('processor/app', 'Processing app deletion', { userId: sessionData.userId, appId })

    if (OTP) OTP = OTP.trim()

    try {
        const findAppResult = await findApp(appId)
        if (!findAppResult.status || !findAppResult.data)
            return structuredReturn(false, findAppResult.code, findAppResult.message)

        const appData = findAppResult.data
        // 验证用户对 App 的所有权
        if (appData.createdByUserId !== sessionData.userId)
            return structuredReturn(false, 403, 'You do not have permission to delete this app')

        const findUserResult = await findUser('id', sessionData.userId)
        if (!findUserResult.status || !findUserResult.data)
            return structuredReturn(false, findUserResult.code, findUserResult.message)

        const userData = findUserResult.data

        // 如果没有 OTP 启动发件流程
        if (!OTP) {
            const sendResult = await sendOTPEmail(userData.email, 'user.userAppDelete.OTP', 5)
            if (!sendResult.status)
                return structuredReturn(false, sendResult.code || 500, sendResult.message || 'Failed to send OTP email')

            return structuredReturn(
                true,
                202,
                'OTP email sent successfully. Please check your email and provide the OTP to proceed with app deletion.',
                { sentOTP: true }
            )
        }

        // 验证 OTP
        const verifyOTPResult = await verifyOTP(userData.email, 'user.userAppDelete.OTP', OTP)
        if (!verifyOTPResult.status)
            return structuredReturn(
                false,
                verifyOTPResult.code || 400,
                verifyOTPResult.message || 'Invalid or expired OTP'
            )

        // 执行删除
        const deleteResult = await removeApp(appId)
        if (!deleteResult.status)
            return structuredReturn(false, deleteResult.code || 500, deleteResult.message || 'Failed to delete app')

        return structuredReturn(true, 200, 'App deleted successfully')
    } catch (error) {
        return serviceErrorHandler(error, 'processor/app', 'Error processing app deletion')
    }
}
