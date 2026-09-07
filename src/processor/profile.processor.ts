import { Player, Profile } from '@generated/prisma/browser'
import { authorizeApp, findApp, isProfileAuthorizedThisApp } from '@service/apps.service'
import { AuditService } from '@service/audit.service'
import { PassportGuard } from '@service/passportguard.service'
import { findProfile, findProfileListByUser, findProfileWithPlayer } from '@service/profile.service'
import { SessionData } from '@service/session.service'
import { findTicket } from '@service/ticket.service'
import { structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const processProfileAuthorizeApp = async (ticket: string, profileId: string, sessionData: SessionData) => {
    logger.debug('processor/profile', 'Processing profile app authorization', {
        ticket: '[REDACTED]',
        profileId,
        userId: sessionData.userId
    })

    try {
        const findTicketResult = await findTicket(ticket)
        if (!findTicketResult.status || !findTicketResult.data)
            return structuredReturn(false, findTicketResult.code || 404, findTicketResult.message || 'Ticket not found')

        const appId = findTicketResult.data.appId

        const checkIfAlreadyAuthorized = await isProfileAuthorizedThisApp(profileId, appId)
        if (!checkIfAlreadyAuthorized.status)
            return structuredReturn(false, checkIfAlreadyAuthorized.code, checkIfAlreadyAuthorized.message)

        if (checkIfAlreadyAuthorized.data?.authorized)
            return structuredReturn(true, 200, 'Profile is already authorized for this app')

        // 检查 App 是否存在
        const appCheckResult = await findApp(appId)
        if (!appCheckResult.status) return structuredReturn(false, appCheckResult.code, appCheckResult.message)

        if (!appCheckResult.data) return structuredReturn(false, 404, 'App not found')

        // 检查 Profile 是否存在以及是否属于当前用户
        const checkProfileResult = await findProfile(profileId)
        if (!checkProfileResult.status)
            return structuredReturn(false, checkProfileResult.code, checkProfileResult.message)

        if (!checkProfileResult.data) return structuredReturn(false, 404, 'Profile not found')

        if (checkProfileResult.data.userId !== sessionData.userId) {
            PassportGuard.count('user.profile.authorizeThatNotBelongToUser')
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.user.profileThatNotBelongToUser',
                details: {
                    profileId,
                    userId: sessionData.userId
                }
            })

            return structuredReturn(false, 403, 'You can only authorize profiles that belong to your account')
        }

        // 检查 当前 Session 是否为 Primary Session，如果不是则进行额外检查，确保当前 Session 绑定的 Profile 与请求授权的 Profile 一致
        if (!sessionData.isPrimary) {
            if (!sessionData.currentProfile) {
                AuditService.recordAudit({
                    action: 'system.process.error',
                    details: {
                        type: 'dataInconsistency',
                        scope: 'processor/profile.processProfileAuthorizeApp',
                        errorMessage:
                            'Current session does not have an associated profile, but is not a Primary Session'
                    },
                    userId: sessionData.userId
                })
                return structuredReturn(false, 500, 'Data inconsistency: Non-primary session without a current profile')
            }

            // 检查 当前 Session 绑定的 Profile 是否与请求授权的 Profile 一致
            if (sessionData.currentProfile.profileId !== profileId)
                return structuredReturn(
                    false,
                    403,
                    'You can only authorize the profile associated with your current session'
                )
        }

        // 执行授权
        const authorizeResult = await authorizeApp('profile', profileId, appId)
        if (!authorizeResult.status) return structuredReturn(false, authorizeResult.code, authorizeResult.message)

        return structuredReturn(true, 200, 'Profile authorized for app successfully', authorizeResult.data)
    } catch (error) {
        return serviceErrorHandler(error, 'processor/profile', 'Error processing profile app authorization')
    }
}

// N + 1 查询，暂时不做优化，正常情况下一个 账户只允许绑定少量的 Profile，不会有性能问题。
export const processProfileSelectFetchList = async (sessionData: SessionData, ticket: string) => {
    logger.debug('processor/profile', 'Processing profile select - fetch list', { userId: sessionData.userId })

    try {
        const findTicketResult = await findTicket(ticket)
        if (!findTicketResult.status || !findTicketResult.data)
            return structuredReturn(false, findTicketResult.code || 404, findTicketResult.message || 'Ticket not found')

        const appId = findTicketResult.data.appId
        // 如果不是 Primary Session 则直接授权绑定的次要 Profile
        if (!sessionData.isPrimary) {
            if (!sessionData.currentProfile)
                return structuredReturn(false, 400, 'Current session does not have an associated profile')

            const findProfileResult = await findProfileWithPlayer(sessionData.currentProfile.profileId)
            if (!findProfileResult.status || !findProfileResult.data)
                return structuredReturn(false, findProfileResult.code, findProfileResult.message)

            const isProfileAuthorizedResult = await isProfileAuthorizedThisApp(
                sessionData.currentProfile.profileId,
                appId
            )

            if (!isProfileAuthorizedResult.status)
                return structuredReturn(false, isProfileAuthorizedResult.code, isProfileAuthorizedResult.message)

            return structuredReturn(true, 200, 'Non-primary session - returning current profile only', {
                is_primary: false,
                profiles: [
                    { ...findProfileResult.data, isAuthorized: isProfileAuthorizedResult.data?.authorized || false }
                ]
            })
        }

        type ProfileWithAuth = Profile & { isAuthorized: boolean } & { player: Player | null }
        let finalData: ProfileWithAuth[] = []

        // 获取用户的 Profile 列表
        const profileListResult = await findProfileListByUser(sessionData.userId)

        // 如果出错或者没有数据都当作失败处理，因为正常情况下用户至少应该有一个 Profile
        if (!profileListResult.status || !profileListResult.data)
            return structuredReturn(false, profileListResult.code, profileListResult.message)

        // 获取每个 Profile 是否授权了当前 App
        for (const profile of profileListResult.data) {
            const isAuthorizedResult = await isProfileAuthorizedThisApp(profile.id, appId)
            if (!isAuthorizedResult.status)
                return structuredReturn(false, isAuthorizedResult.code, isAuthorizedResult.message)

            finalData.push({
                ...profile,
                isAuthorized: isAuthorizedResult.data?.authorized || false
            })
        }

        return structuredReturn(true, 200, 'Primary session - returning all profiles with authorization status', {
            is_primary: true,
            profiles: finalData
        })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/profile', 'Error processing profile select - fetch list')
    }
}

export const processProfileFetchList = async (sessionData: SessionData) => {
    logger.debug('processor/profile', 'Processing profile fetch list', { userId: sessionData.userId })

    try {
        // 获取当前必要变量
        const isPrimary = sessionData.isPrimary
        const userId = sessionData.userId
        const currentProfileId = sessionData.currentProfile?.profileId || null

        if (!isPrimary && !currentProfileId) {
            AuditService.recordAudit({
                action: 'system.process.error',
                details: {
                    type: 'dataInconsistency',
                    scope: 'processor/profile.processProfileFetchList',
                    errorMessage: 'Current session does not have an associated profile, but is not a Primary Session'
                },
                userId: sessionData.userId
            })

            return structuredReturn(false, 500, 'Data inconsistency: Non-primary session without a current profile')
        }

        let profiles = null
        // 非 Primary Session 仅返回当前 Profile
        if (!isPrimary) {
            const findProfileResult = await findProfileWithPlayer(currentProfileId!)
            if (!findProfileResult.status || !findProfileResult.data)
                return structuredReturn(false, findProfileResult.code, findProfileResult.message)

            profiles = [findProfileResult.data]
        } else {
            // Primary Session 返回所有 Profile
            const findProfileListResult = await findProfileListByUser(userId)
            if (!findProfileListResult.status || !findProfileListResult.data)
                return structuredReturn(false, findProfileListResult.code, findProfileListResult.message)

            profiles = findProfileListResult.data
        }

        return structuredReturn(true, 200, 'Profile list fetched successfully', {
            profiles
        })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/profile', 'Error processing profile fetch list')
    }
}
