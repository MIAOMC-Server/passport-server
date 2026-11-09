import { PlayerRole } from '@generated/prisma/enums'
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
import { findProfile, findProfileListByUser, findProfileWithPlayer } from '@service/profile.service'
import { SessionData } from '@service/session.service'
import { findTicket } from '@service/ticket.service'
import { structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

/**
 * @description 用于处理 Subject Consent 逻辑（标记用户授权 App 的信息获取权限），包括 User Consent 和 Profile Consent
 */
export const processSubjectConsent = async (ticket: string, subjectId: string, sessionData: SessionData) => {
    logger.debug('processor/oauth', 'Processing subject OAuth', { ticket, subjectId, sessionData })

    ContextService.setGlobalContext({ userId: sessionData.userId })

    try {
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
            const belongCheckResult = await findProfile(profileId)
            if (!belongCheckResult.status || !belongCheckResult.data)
                return structuredReturn(false, 500, 'Error checking profile ownership')

            if (belongCheckResult.data.userId !== sessionData.userId) {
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

            // ===================================================
            // 关键分支：Primary Session vs Non-Primary Session
            // ===================================================
            if (sessionData.isPrimary) {
                // =========================
                // Primary Session 逻辑
                // =========================

                // 如果是 Primary Session，无需检查可直接继续完成授权
                const authorizeResult = await authorizeApp('profile', profileId, appId)
                if (!authorizeResult.status) return structuredReturn(false, 500, 'Error authorizing app for profile')

                AuditService.recordAudit({
                    action: 'user.profile.oauth.app.authorized',
                    details: { appId, profileId }
                })

                return structuredReturn(true, 200, 'Authorized successfully', { consent: true })
            }

            // =========================
            // Non-Primary Session 逻辑
            // =========================

            // 如果是 Non-Primary Session，则 sessionData 应当有 currentProfileId
            if (!sessionData.currentProfile?.profileId) {
                AuditService.recordAudit({
                    action: 'system.process.error',
                    details: {
                        type: 'dataInconsistency',
                        scope: 'processor/oauth.processProfileOAuth',
                        errorMessage:
                            'Current session does not have an associated profile, but is not a Primary Session'
                    },
                    userId: sessionData.userId
                })
                return structuredReturn(false, 500, 'Data inconsistency: Non-primary session without a current profile')
            }

            // 继续流程，检查 Non-Primary Session 的 currentProfileId 是否与 subjectId 相同
            if (sessionData.currentProfile.profileId !== profileId) {
                return structuredReturn(
                    false,
                    403,
                    'You can only authorize apps for the profile associated with this session'
                )
            }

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

    try {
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
            const userId = sessionData.userId
            const isPrimarySession = sessionData.isPrimary

            if (isPrimarySession) {
                // 如果是 Primary Session 可以获取所有 Profile
                const findProfileListResult = await findProfileListByUser(userId)
                if (
                    !findProfileListResult.status ||
                    !findProfileListResult.data ||
                    findProfileListResult.data?.length === 0
                ) {
                    // 用户在现有逻辑下至少应该有一个 Profile
                    if (findProfileListResult.data?.length === 0)
                        AuditService.recordAudit({
                            action: 'system.process.error',
                            details: {
                                type: 'dataInconsistency',
                                scope: 'processor/oauth.processProfileFetch',
                                errorMessage: 'User has no profiles'
                            },
                            userId
                        })

                    return structuredReturn(false, 500, 'Error fetching profile list for user')
                }

                // 先获取 Profile Id 列表
                const profileList = findProfileListResult.data.map((p) => p.id)

                const areConsentedQuery = await areProfilesAuthorizedThisApp(profileList, appId)
                if (!areConsentedQuery.status || !areConsentedQuery.data)
                    // 这里不可能 404
                    return structuredReturn(false, 500, 'Error checking profile authorization status')

                // 创建 Profile Id 集合
                const consentedSet = new Set(areConsentedQuery.data.authorizedProfileIds)

                // 开始构建 ProfileSubjectItemSchema 列表
                const profileSubjects: ProfileSubjectItemSchema[] = []
                for (const profile of findProfileListResult.data) {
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
            if (!sessionData.currentProfile?.profileId) {
                AuditService.recordAudit({
                    action: 'system.process.error',
                    details: {
                        type: 'dataInconsistency',
                        scope: 'processor/oauth.processProfileFetch',
                        errorMessage:
                            'Current session does not have an associated profile, but is not a Primary Session'
                    },
                    userId
                })
                return structuredReturn(false, 500, 'Data inconsistency: Non-primary session without a current profile')
            }

            const currentProfileId = sessionData.currentProfile.profileId

            const findProfileResult = await findProfileWithPlayer(currentProfileId)
            if (!findProfileResult.status || !findProfileResult.data)
                return structuredReturn(false, 500, 'Error fetching current profile')

            if (findProfileResult.data.userId !== userId) {
                // 理论上不可能发生，因为 Non-Primary Session 的 currentProfileId 应该是属于当前用户的
                AuditService.recordAudit({
                    action: 'system.process.error',
                    details: {
                        type: 'dataInconsistency',
                        scope: 'processor/oauth.processProfileFetch',
                        errorMessage:
                            'Current session profile does not belong to the user, but is not a Primary Session'
                    },
                    userId
                })
                return structuredReturn(false, 500, 'Data inconsistency: Current profile does not belong to user')
            }

            // 继续检查当前 Profile 是否已经授权过
            const isAlreadyConsented = await isProfileAuthorizedThisApp(currentProfileId, appId)
            if (!isAlreadyConsented.status || isAlreadyConsented.data === undefined)
                return structuredReturn(false, 500, 'Error checking profile authorization status')

            // 开始构建 ProfileSubjectItemSchema 列表
            const profileSubjects: ProfileSubjectItemSchema[] = []
            profileSubjects.push({
                subjectId: findProfileResult.data.id,
                subjectName: findProfileResult.data.player?.playerName || 'Unknown Player',
                alreadyConsented: isAlreadyConsented.data?.authorized || false,
                profile: {
                    playerRole: findProfileResult.data.player?.role || PlayerRole.MEMBER,
                    isPrimary: findProfileResult.data.isPrimary
                }
            } satisfies ProfileSubjectItemSchema)

            return structuredReturn(true, 200, 'Subjects fetched successfully', profileSubjects)
        }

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
                // 构建最终返回的 SubjectFetchSchema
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
