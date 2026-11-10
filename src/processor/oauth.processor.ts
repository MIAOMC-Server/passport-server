import { PlayerRole } from '@generated/prisma/enums'
import { processListAvailableProfiles, processProfileAvailabilityCheck } from '@processor/profile.processor'
import {
    areProfilesAuthorizedThisApp,
    authorizeApp,
    findApp,
    isProfileAuthorizedThisApp,
    isUserAuthorizedThisApp
} from '@service/apps.service'
import { AuditService } from '@service/audit.service'
import { ContextService } from '@service/context.service'
import { PassportGuard } from '@service/passportguard.service'
import { SessionData } from '@service/session.service'
import { editTicketData, findTicket, TicketData } from '@service/ticket.service'
import { structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

/**
 * @description 用于处理 Subject Consent 逻辑（标记用户授权 App 的信息获取权限），包括 User Consent 和 Profile Consent
 */
export const processSubjectConsent = async (ticket: string, subjectId: string, sessionData: SessionData) => {
    logger.debug('processor/oauth', 'Processing subject OAuth', { ticket, subjectId, sessionData })

    // 添加全局上下文，方便后续的审计记录
    ContextService.setGlobalContext({ userId: sessionData.userId })

    // 先定义两个函数，分别处理 User Consent 和 Profile Consent 的逻辑
    // =======================
    // User Consent 逻辑
    // =======================
    const processUserConsent = async (subjectId: string, userId: string, appId: string) => {
        if (subjectId !== userId) {
            PassportGuard.count('user.oauth.authAppWithOtherUser')
            // 审计行为
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.user.oauth.authAppWithOtherUser',
                details: { userId, targetUserId: subjectId, appId }
            })
            return structuredReturn(false, 403, 'You can only authorize apps for your own user account')
        }

        // 先检查是否已经授权过
        const isAlreadyAuthorized = await isUserAuthorizedThisApp(userId, appId)
        if (!isAlreadyAuthorized.status || isAlreadyAuthorized.data === undefined)
            return structuredReturn(false, 500, 'Error checking user authorization status')

        // 如果已经授权过，幂等返回成功
        if (isAlreadyAuthorized.data?.authorized)
            return structuredReturn(true, 200, 'User already authorized this app', { consent: true })

        // 这里 User 没有别的检查逻辑了，可执行授权
        const authorizeResult = await authorizeApp('user', userId, appId)
        if (!authorizeResult.status) return structuredReturn(false, 500, 'Error authorizing app for user')

        AuditService.recordAudit({ action: 'user.oauth.app.authorized', details: { appId } })
        return structuredReturn(true, 200, 'Authorized successfully', { consent: true })
    }

    // =======================
    // Profile Consent 逻辑
    // =======================
    const processProfileConsent = async (profileId: string, appId: string, sessionData: SessionData) => {
        // Profile 授权通用前置检查：Profile 是否属于当前用户
        const belongingCheckResult = await processProfileAvailabilityCheck(sessionData, profileId)
        if (!belongingCheckResult.status || !belongingCheckResult.data)
            return structuredReturn(
                false,
                belongingCheckResult.code || 500,
                belongingCheckResult.message || 'Error checking profile availability'
            )

        if (belongingCheckResult.data.ultraVires) {
            PassportGuard.count('user.profile.oauth.authThatNotBelongToUser')
            // 审计行为
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.user.profile.oauth.authThatNotBelongToUser',
                details: { userId: sessionData.userId, profileId: profileId, appId }
            })
            return structuredReturn(false, 403, 'You can only authorize apps for your own profiles')
        }

        // 检查是否已经授权过
        const isAlreadyAuthorized = await isProfileAuthorizedThisApp(profileId, appId)
        if (!isAlreadyAuthorized.status || isAlreadyAuthorized.data === undefined)
            return structuredReturn(false, 500, 'Error checking profile authorization status')

        // 如果已经授权过，幂等返回成功
        if (isAlreadyAuthorized.data?.authorized)
            return structuredReturn(true, 200, 'Profile already authorized this app', { consent: true })

        // 继续完成授权
        const authorizeResult = await authorizeApp('profile', profileId, appId)
        if (!authorizeResult.status) return structuredReturn(false, 500, 'Error authorizing app for profile')

        AuditService.recordAudit({
            action: 'user.profile.oauth.app.authorized',
            details: { appId, profileId },
            profileId: profileId
        })
        return structuredReturn(true, 200, 'Authorized successfully', { consent: true })
    }

    // 开始 处理 Subject Consent 逻辑
    try {
        const ticketData = await findTicket(ticket)
        if (!ticketData.status || !ticketData.data)
            return structuredReturn(false, ticketData.code || 500, ticketData.message || 'Error finding ticket')

        switch (ticketData.data.subjectType) {
            case 'USER':
                return await processUserConsent(subjectId, sessionData.userId, ticketData.data.appId)
            case 'PROFILE':
                return await processProfileConsent(subjectId, ticketData.data.appId, sessionData)
            default:
                return structuredReturn(false, 400, 'Invalid subject type in ticket data')
        }
    } catch (error) {
        return serviceErrorHandler(error, 'processor/oauth', 'Error processing subject OAuth')
    }
}

interface SubjectFetchAppInfoSchema {
    id: string
    name: string
    description: string | null
    appIcon: string | null
    appUrl: string | null
    scopes: string[]
}

interface UserSubjectItemSchema {
    subjectId: string
    subjectName: string
    alreadyConsented: boolean
}

interface ProfileSubjectItemSchema {
    subjectId: string
    subjectName: string
    alreadyConsented: boolean
    profile: {
        playerRole: PlayerRole
        isPrimary: boolean
    }
}
type SubjectFetchSchema =
    | {
          subjectType: 'user'
          appInfo: SubjectFetchAppInfoSchema
          subject: UserSubjectItemSchema
      }
    | {
          subjectType: 'profile'
          appInfo: SubjectFetchAppInfoSchema
          subjects: ProfileSubjectItemSchema[]
      }

export const processSubjectFetch = async (ticket: string, sessionData: SessionData) => {
    logger.debug('processor/oauth', 'Processing subject fetch', { ticket: ticket.slice(0, 10) + '...' })
    ContextService.setGlobalContext({ userId: sessionData.userId })

    // 先定义两个函数，分别处理 User Subject 和 Profile Subject 的获取逻辑
    const fetchUserSubject = async (appId: string, sessionData: SessionData) => {
        const userId = sessionData.userId

        const isAlreadyConsented = await isUserAuthorizedThisApp(userId, appId)
        if (!isAlreadyConsented.status || isAlreadyConsented.data === undefined)
            return structuredReturn(false, 500, 'Error checking user authorization status')

        const userSubject: UserSubjectItemSchema = {
            subjectId: userId,
            subjectName: sessionData.username,
            alreadyConsented: isAlreadyConsented.data?.authorized || false
        }

        return structuredReturn(true, 200, 'Subject fetched successfully', userSubject)
    }

    const fetchProfileSubjects = async (appId: string, sessionData: SessionData) => {
        const isPrimarySession = sessionData.isPrimary

        if (isPrimarySession) {
            // 如果是 Primary Session 可以获取所有 Profile
            const findAvailableProfileResult = await processListAvailableProfiles(sessionData)
            if (!findAvailableProfileResult.status || !findAvailableProfileResult.data)
                return structuredReturn(
                    false,
                    findAvailableProfileResult.code || 500,
                    findAvailableProfileResult.message || 'Error fetching available profiles'
                )

            if (findAvailableProfileResult.data.isPrimary === false)
                return structuredReturn(false, 500, 'Data inconsistency: Primary session returned non-primary profiles')

            const profileList = findAvailableProfileResult.data.profiles
            // 先获取 Profile Id 列表
            const profileIds = profileList.map((p) => p.id)

            const areConsentedQuery = await areProfilesAuthorizedThisApp(profileIds, appId)
            if (!areConsentedQuery.status || !areConsentedQuery.data)
                // 这里不可能 404
                return structuredReturn(false, 500, 'Error checking profile authorization status')

            // 创建 Profile Id 集合
            const consentedSet = new Set(areConsentedQuery.data.authorizedProfileIds)

            // 开始构建 ProfileSubjectItemSchema 列表
            const profileSubjects: ProfileSubjectItemSchema[] = []
            for (const profile of profileList) {
                const alreadyConsented = consentedSet.has(profile.id)

                profileSubjects.push({
                    subjectId: profile.id,
                    subjectName: profile.player?.playerName || 'Unknown Player',
                    alreadyConsented,
                    profile: {
                        playerRole: profile.player?.role || PlayerRole.MEMBER,
                        isPrimary: profile.isPrimary
                    }
                } satisfies ProfileSubjectItemSchema)
            }
            return structuredReturn(true, 200, 'Subjects fetched successfully', profileSubjects)
        }

        // =========================
        // Non-Primary Session 逻辑
        // =========================

        // 如果是 Non-Primary Session，则 sessionData 应当有 currentProfileId
        const findAvailableProfileResult = await processListAvailableProfiles(sessionData)
        if (!findAvailableProfileResult.status || !findAvailableProfileResult.data)
            return structuredReturn(
                false,
                findAvailableProfileResult.code || 500,
                findAvailableProfileResult.message || 'Error fetching available profiles'
            )

        if (findAvailableProfileResult.data.isPrimary === true)
            return structuredReturn(false, 500, 'Data inconsistency: Non-primary session returned primary profiles')

        // processListAvailableProfiles 理论上只会返回一个 Profile
        const availableProfile = findAvailableProfileResult.data.profile
        const currentProfile = availableProfile

        // 继续检查当前 Profile 是否已经授权过
        const isAlreadyConsented = await isProfileAuthorizedThisApp(currentProfile.id, appId)
        if (!isAlreadyConsented.status || isAlreadyConsented.data === undefined)
            return structuredReturn(false, 500, 'Error checking profile authorization status')

        // 开始构建 ProfileSubjectItemSchema 列表
        const profileSubjects: ProfileSubjectItemSchema[] = []
        profileSubjects.push({
            subjectId: currentProfile.id,
            subjectName: currentProfile.player?.playerName || 'Unknown Player',
            alreadyConsented: isAlreadyConsented.data?.authorized || false,
            profile: {
                playerRole: currentProfile.player?.role || PlayerRole.MEMBER,
                isPrimary: currentProfile.isPrimary
            }
        } satisfies ProfileSubjectItemSchema)

        return structuredReturn(true, 200, 'Subjects fetched successfully', profileSubjects)
    }

    // 开始处理 Subject Fetch 逻辑
    try {
        const findTicketResult = await findTicket(ticket)
        if (!findTicketResult.status || !findTicketResult.data)
            return structuredReturn(
                false,
                findTicketResult.code || 500,
                findTicketResult.message || 'Error finding ticket'
            )
        const ticketData = findTicketResult.data

        const findAppResult = await findApp(ticketData.appId)
        if (!findAppResult.status || !findAppResult.data)
            return structuredReturn(false, findAppResult.code || 500, findAppResult.message || 'Error finding app')

        const appInfo: SubjectFetchAppInfoSchema = {
            id: findAppResult.data.id,
            name: findAppResult.data.name,
            description: findAppResult.data.description,
            appIcon: findAppResult.data.appIcon,
            appUrl: findAppResult.data.appUrl,
            scopes: findAppResult.data.scopes
        }

        let finalResult: SubjectFetchSchema
        switch (ticketData.subjectType) {
            case 'USER': {
                const result = await fetchUserSubject(ticketData.appId, sessionData)
                if (!result.status || !result.data) return result
                finalResult = {
                    subjectType: 'user',
                    appInfo,
                    subject: result.data
                }
                break
            }
            case 'PROFILE': {
                const result = await fetchProfileSubjects(ticketData.appId, sessionData)
                if (!result.status || !result.data) return result

                finalResult = {
                    subjectType: 'profile',
                    appInfo,
                    subjects: result.data
                }
                break
            }
            default:
                return structuredReturn(false, 400, 'Invalid subject type in ticket data')
        }

        return structuredReturn(true, 200, 'Subjects fetched successfully', finalResult)
    } catch (error) {
        return serviceErrorHandler(error, 'processor/oauth', 'Error processing subject fetch')
    }
}

/**
 * @todo 这里应该同步生成 Introspect Token 的，但是 Introspect 还不支持 User Subject，改完 Introspect 逻辑后再回来修改
 */
export const processSubjectAuthorize = async (ticket: string, subjectId: string, sessionData: SessionData) => {
    logger.debug('processor/oauth', 'Processing subject select', { ticket: ticket.slice(0, 10) + '...', subjectId })
    ContextService.setGlobalContext({ userId: sessionData.userId })

    const processUserAuthorize = async (ticketData: TicketData, sessionData: SessionData, subjectId: string) => {
        // 检查 subjectId 是否与 sessionData.userId 一致
        if (subjectId !== sessionData.userId) {
            PassportGuard.count('user.oauth.authAppWithOtherUser')
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.user.oauth.authAppWithOtherUser',
                details: {
                    userId: sessionData.userId,
                    targetUserId: subjectId,
                    appId: ticketData.appId
                }
            })
            return structuredReturn(false, 403, 'You can only authorize apps for your own user account')
        }

        // 修改 Ticket 数据，标记为已授权
        const editResult = await editTicketData(ticket, { subjectId, isProcessed: true, allowRedeem: true })
        if (!editResult.status) return structuredReturn(false, 500, 'Error updating ticket data')

        return structuredReturn(true, 200, 'Authorized successfully', { authorized: true })
    }

    const processProfileAuthorize = async (ticketData: TicketData, sessionData: SessionData, subjectId: string) => {
        // 检查 当前 Profile 是否允许被授权
        const profileCheckResult = await processProfileAvailabilityCheck(sessionData, subjectId)
        if (!profileCheckResult.status || !profileCheckResult.data)
            return structuredReturn(
                false,
                profileCheckResult.code || 500,
                profileCheckResult.message || 'Error checking profile availability'
            )

        if (profileCheckResult.data.ultraVires) {
            PassportGuard.count('user.profile.oauth.authThatNotBelongToUser')
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.user.profile.oauth.authThatNotBelongToUser',
                details: {
                    userId: sessionData.userId,
                    profileId: subjectId,
                    appId: ticketData.appId
                }
            })
            return structuredReturn(false, 403, 'You can only authorize apps for your own profiles')
        }

        // 修改 Ticket 数据，标记为已授权
        const editResult = await editTicketData(ticket, { subjectId, isProcessed: true, allowRedeem: true })
        if (!editResult.status) return structuredReturn(false, 500, 'Error updating ticket data')

        return structuredReturn(true, 200, 'Profile authorized successfully', { authorized: true })
    }

    try {
        // 先获取 ticket 数据
        const findTicketResult = await findTicket(ticket)
        if (!findTicketResult.status || !findTicketResult.data)
            return structuredReturn(
                false,
                findTicketResult.code || 500,
                findTicketResult.message || 'Error finding ticket'
            )

        const ticketData = findTicketResult.data

        if (ticketData.isProcessed) return structuredReturn(false, 410, 'Ticket has already been processed')

        switch (ticketData.subjectType) {
            case 'USER':
                return await processUserAuthorize(ticketData, sessionData, subjectId)
            case 'PROFILE':
                return await processProfileAuthorize(ticketData, sessionData, subjectId)
            default:
                return structuredReturn(false, 400, 'Invalid subject type in ticket data')
        }
    } catch (error) {
        return serviceErrorHandler(error, 'processor/oauth', 'Error processing subject select')
    }
}
