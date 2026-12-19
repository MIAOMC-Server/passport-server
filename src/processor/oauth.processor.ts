import { AppStatus, PlayerRole, SubjectType } from '@generated/prisma/enums'
import { AppScope, RequiredIdentityDataShape, ScopeRequired } from '@passport-types/appScopes.type'
import { buildCacheKey } from '@passport-types/cache.type'
import { processIntrospectGeneration } from '@processor/introspect.processor'
import { processListAvailableProfiles, processProfileAvailabilityCheck } from '@processor/profile.processor'
import { OAuthIntrospectRequireRequest } from '@schema/oauth.schema'
import {
    areProfilesAuthorizedThisApp,
    authorizeApp,
    findApp,
    isProfileAuthorizedThisApp,
    isSubjectAuthorizedThisApp,
    isUserAuthorizedThisApp
} from '@service/app.service'
import { AuditService } from '@service/audit.service'
import { ContextService } from '@service/context.service'
import { editIntrospect, findIntrospect, IntrospectTokenData } from '@service/introspect.service'
import { findPairwisedSubject } from '@service/pairwise.service'
import { PassportGuard } from '@service/passportguard.service'
import { findProfileListByUser, findProfileWithPlayer } from '@service/profile.service'
import { SessionData } from '@service/session.service'
import { editTicketData, findTicket, generateTicket, revokeTicket, TicketData } from '@service/ticket.service'
import { findUser } from '@service/user.service'
import { AppIdentityScopeHelper, IdentityFullData } from '@util/appScopeHelper.util'
import { currentTimestamp, normalizeSingleUrl, structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { appConfig } from '@util/getConfig.util'
import { lockOperation, unlockOperation } from '@util/lock.util'
import { logger } from '@util/logger.util'
import { randomUUID } from 'crypto'

const BASE_URL: string = appConfig('DOMAIN', 'string', 'https://passport.miaomc.cn') as string
const PASSPORT_AUTHORIZE_URL = `${BASE_URL.endsWith('/') ? BASE_URL.slice(0, -1) : BASE_URL}/authorize?ticket={ticket}`

/**
 * @description 处理 App Ticket 的初始化逻辑
 */
export const processAppTicketInitialization = async (appId: string, redirectUrl: string) => {
    logger.debug('processor/app', 'Initializing app ticket', { appId })

    try {
        // 获取 App 信息
        const findAppResult = await findApp(appId)
        if (!findAppResult.status || !findAppResult.data) {
            logger.warn('processor/app', 'App not found during ticket initialization', { appId })
            return structuredReturn(false, findAppResult.code, findAppResult.message)
        }

        if (findAppResult.data.status !== AppStatus.active) {
            return structuredReturn(false, 403, `App is ${findAppResult.data.status}`)
        }

        // 校验 redirectUrl 是否在 App 的 callbackUrls 中（callbackUrls 已在入库时 normalize）
        const appCallbackUrls = findAppResult.data.callbackUrls
        if (appCallbackUrls.length === 0) return structuredReturn(false, 400, 'App has no registered callback URLs')

        const normalizedRedirectUrlResult = normalizeSingleUrl(redirectUrl)
        if (!normalizedRedirectUrlResult.status) return structuredReturn(false, 400, 'Invalid redirect URL provided')

        if (!appCallbackUrls.includes(normalizedRedirectUrlResult.data))
            return structuredReturn(false, 400, 'Provided redirect URL is not registered for this app')

        // 生成 Ticket
        const expireAt = currentTimestamp() + 15 * 60 // Ticket 有效期为 15 分钟

        const ticketData = {
            appId,
            subjectType: findAppResult.data.subjectType,
            expireAt,
            redirectUrl,
            isProcessed: false,
            allowRedeem: false
        } satisfies TicketData

        const ticketCreateResult = await generateTicket(ticketData)
        if (!ticketCreateResult.status || !ticketCreateResult.data) {
            logger.error('processor/app', 'Failed to generate ticket', { appId, error: ticketCreateResult })
            return structuredReturn(false, ticketCreateResult.code, 'Failed to generate ticket')
        }

        const redirectTo = PASSPORT_AUTHORIZE_URL.replace('{ticket}', ticketCreateResult.data)

        logger.info('processor/app', 'App ticket initialized successfully', {
            appId,
            ticket: '[REDACTED]'
        })

        return structuredReturn(true, 200, 'Ticket initialized successfully', {
            ticket: ticketCreateResult.data,
            redirectTo
        })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/app', 'Error initializing app ticket')
    }
}

/**
 * @description 用于处理 Subject Consent 逻辑（标记用户授权 App 的信息获取权限），包括 User Consent 和 Profile Consent
 */
export const processSubjectConsent = async (ticket: string, subjectId: string, sessionData: SessionData) => {
    logger.debug('processor/oauth', 'Processing subject OAuth', { ticket, subjectId })

    // 添加全局上下文，方便后续的审计记录
    ContextService.setGlobalContext({ userId: sessionData.userId })

    // 先定义两个函数，分别处理 User Consent 和 Profile Consent 的逻辑
    // =======================
    // User Consent 逻辑
    // =======================
    const processUserConsent = async (subjectId: string, userId: string, appId: string, sessionData: SessionData) => {
        if (subjectId !== userId) {
            PassportGuard.count('user.oauth.authAppWithOtherUser')
            // 审计行为
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.user.oauth.authAppWithOtherUser',
                details: { userId, targetUserId: subjectId, appId }
            })
            return structuredReturn(false, 403, 'You can only authorize apps for your own user account')
        }

        // 检查是否是 Primary Session
        if (!sessionData.isPrimary)
            return structuredReturn(false, 403, 'Non-primary sessions cannot authorize apps for user accounts')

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

        if (belongingCheckResult.data && belongingCheckResult.data.ultraVires) {
            PassportGuard.count('user.profile.oauth.authThatNotBelongToUser')
            // 审计行为
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.user.profile.oauth.authThatNotBelongToUser',
                details: { userId: sessionData.userId, profileId: profileId, appId }
            })
            return structuredReturn(false, 403, 'You can only authorize apps for your own profiles')
        }

        if (!belongingCheckResult.status || !belongingCheckResult.data)
            return structuredReturn(
                false,
                belongingCheckResult.code || 500,
                belongingCheckResult.message || 'Error checking profile availability'
            )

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
            case 'user':
                return await processUserConsent(subjectId, sessionData.userId, ticketData.data.appId, sessionData)
            case 'profile':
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

        // 非 Primary Session 拦截，并回空
        if (!sessionData.isPrimary)
            return structuredReturn(
                false,
                403,
                'Non-primary sessions cannot fetch user subjects, please elevate your session first',
                { needElevation: true }
            )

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
                        playerRole: profile.player?.role || PlayerRole.member,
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
                playerRole: currentProfile.player?.role || PlayerRole.member,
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
            case 'user': {
                const result = await fetchUserSubject(ticketData.appId, sessionData)
                if (result.data && 'needElevation' in result.data) return { ...result, data: result.data }
                if (!result.status || !result.data) return { ...result, data: undefined }

                finalResult = {
                    subjectType: 'user',
                    appInfo,
                    subject: result.data
                }

                break
            }
            case 'profile': {
                const result = await fetchProfileSubjects(ticketData.appId, sessionData)
                if (!result.status || !result.data) return { ...result, data: undefined }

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

export const processSubjectAuthorize = async (ticket: string, subjectId: string, sessionData: SessionData) => {
    logger.debug('processor/oauth', 'Processing subject select', { ticket: ticket.slice(0, 10) + '...', subjectId })
    ContextService.setGlobalContext({ userId: sessionData.userId })

    const lockKey = buildCacheKey('app.oauth.ticket.authorize.lock', { ticket })
    const lockToken = randomUUID()
    const lockAcquired = await lockOperation(
        lockKey,
        lockToken,
        30,
        'Something went wrong, please refresh page or request new one'
    )
    if (!lockAcquired.status) return lockAcquired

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

        if (!sessionData.isPrimary)
            return structuredReturn(false, 403, 'Non-primary sessions cannot authorize apps for user accounts', {
                authorized: false
            })

        return structuredReturn(true, 200, 'Authorized successfully', { authorized: true })
    }

    const processProfileAuthorize = async (ticketData: TicketData, sessionData: SessionData, subjectId: string) => {
        // 检查 当前 Profile 是否允许被授权
        const profileCheckResult = await processProfileAvailabilityCheck(sessionData, subjectId)
        if (profileCheckResult.data && profileCheckResult.data.ultraVires) {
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

        if (!profileCheckResult.status || !profileCheckResult.data)
            return structuredReturn(
                false,
                profileCheckResult.code || 500,
                profileCheckResult.message || 'Error checking profile availability'
            )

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
        if (!ticketData.redirectUrl) return structuredReturn(false, 400, 'Ticket has no redirect URL')

        let processResult
        switch (ticketData.subjectType) {
            case 'user':
                processResult = await processUserAuthorize(ticketData, sessionData, subjectId)
                break
            case 'profile':
                processResult = await processProfileAuthorize(ticketData, sessionData, subjectId)
                break
            default:
                return structuredReturn(false, 400, 'Invalid subject type in ticket data')
        }

        if (!processResult.status) return structuredReturn(false, processResult.code, processResult.message)

        // 生成 introspectToken
        const itGenerateResult = await processIntrospectGeneration(ticketData.appId, ticketData.subjectType, subjectId)
        if (!itGenerateResult.status || !itGenerateResult.data)
            return structuredReturn(
                false,
                itGenerateResult.code || 500,
                itGenerateResult.message || 'Error generating introspect token'
            )

        const introspectToken = itGenerateResult.data.token

        // 修改 Ticket 数据，标记为已授权 并附上 introspectToken
        const editResult = await editTicketData(ticket, {
            subjectId,
            isProcessed: true,
            allowRedeem: true,
            introspectToken
        } satisfies Partial<TicketData>)
        if (!editResult.status) return structuredReturn(false, 500, 'Error updating ticket data')

        return structuredReturn(true, 200, 'Subject authorized successfully', {
            authorized: true,
            redirect_to: ticketData.redirectUrl
        })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/oauth', 'Error processing subject select')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

export const processAppTicketRedemption = async (ticket: string, appId: string) => {
    logger.debug('processor/app', 'Redeeming app ticket', { appId, ticket })
    // 防止并发和重复兑换，锁定 Ticket Redemption 过程
    const lockKey = buildCacheKey('app.oauth.ticket.redeem.lock', { appId, ticket })
    const lockToken = randomUUID()
    const lockResult = await lockOperation(
        lockKey,
        lockToken,
        60,
        'Ticket redemption is currently being processed. Please try again later.'
    )
    if (!lockResult.status) return lockResult

    try {
        // 先获取 Ticket 信息
        const findTicketResult = await findTicket(ticket)
        if (!findTicketResult.status || !findTicketResult.data)
            return structuredReturn(
                false,
                findTicketResult.code || 500,
                findTicketResult.message || 'Error finding ticket'
            )

        const ticketData = findTicketResult.data

        // 检查 Ticket 是否已经被兑换 或 过期
        if (ticketData.redeemedAt || ticketData.expireAt < currentTimestamp())
            return structuredReturn(false, 410, 'This ticket has expired or has already been redeemed')

        // 检查越权
        if (ticketData.appId !== appId) {
            PassportGuard.count('app.introspect.unmatchedAppId')
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.app.redeemIntrospectNotBelongToThisApp',
                details: { appId, targetAppId: ticketData.appId }
            })
            return structuredReturn(false, 403, 'This ticket does not belong to the specified app')
        }

        // 检查 Ticket 是否已经被处理过
        if (!ticketData.isProcessed || !ticketData.allowRedeem || !ticketData.introspectToken)
            return structuredReturn(false, 400, 'This ticket is not eligible for redemption')

        // 兑换 Ticket，返回 introspectToken
        const redeemResult = await editTicketData(ticket, { redeemedAt: currentTimestamp() })
        if (!redeemResult.status) return structuredReturn(false, 500, 'Error redeeming ticket')

        // 异步 revoke Ticket
        void revokeTicket(ticket)

        return structuredReturn(true, 200, 'Ticket redeemed successfully', {
            introspectToken: ticketData.introspectToken
        })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/app', 'Error redeeming app introspect token')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

/**
 * @description 文件内部函数，用于处理 introspectToken 的 requiredData 解析逻辑
 */
const processResolveRequiredData = async (introspectData: IntrospectTokenData, appScope: AppScope[]) => {
    logger.debug('processor/app', 'Resolving required data for introspect token')

    try {
        // 获取 App 申请的 Scope
        // 先 normalize
        const normalizedScopes = AppIdentityScopeHelper.normalize(appScope)
        const scopes: AppScope[] = normalizedScopes

        // 获取 App Required Data
        let requiredData

        switch (introspectData.subjectType) {
            case 'user': {
                const findUserResult = await findUser('id', introspectData.internalData.originalSubjectId)
                if (!findUserResult.status || !findUserResult.data)
                    return structuredReturn(
                        false,
                        findUserResult.code || 500,
                        findUserResult.message || 'Error finding user'
                    )

                const findProfilesResult = await findProfileListByUser(introspectData.internalData.originalSubjectId)
                if (!findProfilesResult.status || !findProfilesResult.data)
                    return structuredReturn(
                        false,
                        findProfilesResult.code || 500,
                        findProfilesResult.message || 'Error finding profiles for user'
                    )

                const userData = findUserResult.data
                const userProfiles = findProfilesResult.data

                const requiredProfiles: ScopeRequired<'passport:identity:full:user'>['profiles'] = []

                userProfiles.forEach((profile) => {
                    if (!profile.player || !profile.player.playerName || !profile.player.uuid || !profile.player.role) {
                        AuditService.recordAudit({
                            action: 'system.process.error',
                            details: {
                                type: 'dataInconsistency',
                                scope: 'processor.app.resolveRequiredData',
                                errorMessage: `Profile ${profile} has no associated player data`
                            }
                        })
                        return
                    }

                    requiredProfiles.push({
                        status: profile.status,
                        isPrimary: profile.isPrimary,
                        player: {
                            name: profile.player.playerName,
                            role: profile.player.role,
                            uuid: profile.player.uuid
                        }
                    })
                })

                const fullData = {
                    status: userData.status,
                    displayName: userData.displayName,
                    role: userData.globalRole,
                    username: userData.username,
                    email: userData.email,
                    profiles: requiredProfiles
                } satisfies IdentityFullData<'user'>

                requiredData = AppIdentityScopeHelper.buildRequiredData('user', scopes, fullData)
                break
            }
            case 'profile': {
                const findProfileResult = await findProfileWithPlayer(introspectData.internalData.originalSubjectId)
                if (!findProfileResult.status || !findProfileResult.data)
                    return structuredReturn(
                        false,
                        findProfileResult.code || 500,
                        findProfileResult.message || 'Error finding profile'
                    )

                const profileData = findProfileResult.data

                const fullData = {
                    status: profileData.status,
                    isPrimary: profileData.isPrimary,
                    player: {
                        name: profileData.player?.playerName ? profileData.player?.playerName : 'Unknown Player',
                        role: profileData.player?.role ? profileData.player?.role : PlayerRole.member,
                        uuid: profileData.player?.uuid ? profileData.player?.uuid : 'Unknown UUID'
                    }
                } satisfies IdentityFullData<'profile'>

                requiredData = AppIdentityScopeHelper.buildRequiredData('profile', scopes, fullData)
                break
            }
            default:
                return structuredReturn(false, 400, 'Invalid subject type in introspect data')
        }

        // 跟新 introspectToken requiredData
        return structuredReturn(true, 200, 'Required data resolved successfully', {
            requiredData
        })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/app', 'Error resolving required data for introspect token')
    }
}

export const processAppIntrospectRedeem = async (it: string, appId: string) => {
    logger.debug('processor/app', 'Redeeming app introspect token', { introspectToken: it.slice(0, 10) + '...' })

    try {
        // 先查找App 信息
        const findAppResult = await findApp(appId)
        if (!findAppResult.status || !findAppResult.data)
            return structuredReturn(false, findAppResult.code || 500, findAppResult.message || 'Error finding app')

        const appData = findAppResult.data
        const normalizedScopes = AppIdentityScopeHelper.normalize(appData.scopes)

        // 查找 introspectToken 信息
        const findIntrospectResult = await findIntrospect(it)
        if (!findIntrospectResult.status || !findIntrospectResult.data)
            return structuredReturn(
                false,
                findIntrospectResult.code || 500,
                findIntrospectResult.message || 'Error finding introspect token'
            )

        const introspectData = findIntrospectResult.data

        // 检查 Token 是否属于该 App
        if (introspectData.appId !== appId) {
            PassportGuard.count('app.introspect.unmatchedAppId')
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.app.redeemIntrospectNotBelongToThisApp',
                details: { appId, targetAppId: introspectData.appId }
            })
            return structuredReturn(false, 403, 'This introspect token does not belong to the specified app')
        }

        // 冗余检查，确保 introspectToken 还未过期
        if (introspectData.metaData.expiredAt < currentTimestamp())
            return structuredReturn(false, 410, 'This introspect token has expired')

        // 用户是否已经授权过该 App
        const authorizeCheckResult = await isSubjectAuthorizedThisApp(
            appId,
            introspectData.subjectType,
            introspectData.internalData.originalSubjectId
        )
        if (!authorizeCheckResult.status || authorizeCheckResult.data === undefined)
            return structuredReturn(false, 500, 'Error checking subject authorization status')

        if (!authorizeCheckResult.data?.authorized)
            return structuredReturn(false, 403, 'Subject has not authorized this app')

        // 开始解析 RequiredData
        let requiredData: RequiredIdentityDataShape
        let needUpdateRequiredData = false

        // 查看 缓存是否 已经解析过 requiredData
        if (introspectData.internalData.requiredDataLastUpdatedAt) {
            // 如果存在 RequiredData
            const TTL = 10 * 60
            const lastUpdatedAt = introspectData.internalData.requiredDataLastUpdatedAt

            // 如果缓存过期，则需要重新解析 requiredData
            if (currentTimestamp() > lastUpdatedAt + TTL) {
                needUpdateRequiredData = true
            }

            // 如果缓存时间存在，但 requiredData 不存在，则需要重新解析 requiredData
            if (
                !introspectData.requiredData &&
                !normalizedScopes.includes('passport:identity:none' satisfies AppScope)
            ) {
                needUpdateRequiredData = true
            }
        } else {
            // 如果不存在 RequiredData，则需要解析
            needUpdateRequiredData = true
        }

        // 重新解析 requiredData
        if (needUpdateRequiredData) {
            const requiredDataResult = await processResolveRequiredData(introspectData, normalizedScopes)
            if (!requiredDataResult.status || !requiredDataResult.data)
                return structuredReturn(
                    false,
                    requiredDataResult.code || 500,
                    requiredDataResult.message || 'Error resolving required data'
                )

            requiredData = requiredDataResult.data.requiredData

            // 更新 introspectToken 的 requiredData 和 requiredDataLastUpdatedAt
            const editIntrospectResult = await editIntrospect(it, {
                requiredData,
                internalData: {
                    ...introspectData.internalData,
                    requiredDataLastUpdatedAt: currentTimestamp()
                }
            } satisfies Partial<IntrospectTokenData>)

            // 修改错误不应该阻塞兑换
            if (!editIntrospectResult.status)
                logger.warn('processor/app', 'Failed to update introspect token requiredData', {
                    introspectToken: it.slice(0, 10)
                })
        } else {
            // 如果不需要更新，则直接使用 introspectData 中的 requiredData
            requiredData = introspectData.requiredData as RequiredIdentityDataShape
        }

        // 剔除 InternalData
        const finalResult = {
            ...introspectData,
            appScope: normalizedScopes,
            requiredData,
            internalData: undefined
        }

        return structuredReturn(true, 200, 'Introspect token redeemed successfully', {
            introspectData: finalResult,
            requiredData
        })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/app', 'Error redeeming app introspect token')
    }
}

export type ResolveRequireClaimSubjectIdentifier = { introspectToken: string } | { subjectId: string }

interface ResolvedSubjectResult {
    resolvedSubjectId: string
    userId: string
    pairwisedSubjectId: string
}

/**
 * @description 文件内部函数，用于解析 require 的 subject
 */
const processResolveRequireClaimSubject = async (
    appId: string,
    appSubjectType: SubjectType,
    appPairwiseEnabled: boolean,
    identifier: ResolveRequireClaimSubjectIdentifier
) => {
    logger.debug('processor/app', 'Resolving require claim subject', { appSubjectType, identifier })

    const successReturn = (data: ResolvedSubjectResult) =>
        structuredReturn(true, 200, 'Require claim subject resolved successfully', data)

    try {
        // 分支 1：通过 introspectToken 解析
        if ('introspectToken' in identifier) {
            const res = await findIntrospect(identifier.introspectToken)
            if (!res.status || !res.data) {
                return structuredReturn(false, res.code || 500, res.message || 'Error finding introspect token')
            }

            const introspectData = res.data
            if (appId !== introspectData.appId) {
                PassportGuard.count('app.introspect.unmatchedAppId')
                AuditService.recordSecurityLog({
                    action: 'security.dangerouslyRequest.app.redeemIntrospectNotBelongToThisApp',
                    details: { appId, targetAppId: introspectData.appId }
                })
                return structuredReturn(false, 403, 'This introspect token does not belong to the specified app')
            }

            if (introspectData.metaData.expiredAt < currentTimestamp()) {
                return structuredReturn(false, 410, 'This introspect token has expired')
            }

            return successReturn({
                pairwisedSubjectId: introspectData.subjectId,
                resolvedSubjectId: introspectData.internalData.originalSubjectId,
                userId: introspectData.internalData.userId
            })
        }

        // 分支 2：通过 subjectId 解析（开启了 Pairwise）
        if (appPairwiseEnabled) {
            const res = await findPairwisedSubject(identifier.subjectId)
            if (!res.status || !res.data) {
                return structuredReturn(false, res.code || 500, res.message || 'Error resolving pairwise subject')
            }

            const pairwiseData = res.data
            if (pairwiseData.appId !== appId) {
                PassportGuard.count('app.introspect.unmatchedAppId')
                AuditService.recordSecurityLog({
                    action: 'security.dangerouslyRequest.app.pairwiseNotBelongToThisApp',
                    details: { appId, targetAppId: pairwiseData.appId }
                })
                return structuredReturn(false, 403, 'This pairwise subject does not belong to the specified app')
            }

            if (appSubjectType === 'user') {
                if (pairwiseData.subjectType !== 'user' || !pairwiseData.user) {
                    return structuredReturn(false, 400, 'Pairwise subject type mismatch: expected user')
                }
                return successReturn({
                    pairwisedSubjectId: identifier.subjectId,
                    resolvedSubjectId: pairwiseData.user.id,
                    userId: pairwiseData.user.id
                })
            }

            if (appSubjectType === 'profile') {
                if (pairwiseData.subjectType !== 'profile' || !pairwiseData.profile) {
                    return structuredReturn(false, 400, 'Pairwise subject type mismatch: expected profile')
                }
                return successReturn({
                    pairwisedSubjectId: identifier.subjectId,
                    resolvedSubjectId: pairwiseData.profile.id,
                    userId: pairwiseData.profile.user.id
                })
            }

            return structuredReturn(false, 400, 'Invalid app subject type')
        }

        // 分支 3：通过 subjectId 解析（未开启 Pairwise）
        if (appSubjectType === 'user') {
            return successReturn({
                pairwisedSubjectId: identifier.subjectId,
                resolvedSubjectId: identifier.subjectId,
                userId: identifier.subjectId
            })
        }

        if (appSubjectType === 'profile') {
            const res = await findProfileWithPlayer(identifier.subjectId)
            if (!res.status || !res.data) {
                return structuredReturn(false, res.code || 500, res.message || 'Error finding profile')
            }

            return successReturn({
                pairwisedSubjectId: identifier.subjectId,
                resolvedSubjectId: identifier.subjectId,
                userId: res.data.userId
            })
        }

        return structuredReturn(false, 400, 'Invalid app subject type')
    } catch (error) {
        return serviceErrorHandler(error, 'processor/app', 'Error resolving require claim subject')
    }
}

type RequiredData = OAuthIntrospectRequireRequest['required']
export const processAppIntrospectRequire = async (
    appId: string,
    requiredClaims: RequiredData,
    identifier: ResolveRequireClaimSubjectIdentifier
) => {
    logger.debug('processor/app', 'Processing app introspect require', {
        requiredClaims
    })

    try {
        const findAppResult = await findApp(appId)
        if (!findAppResult.status || !findAppResult.data)
            return structuredReturn(false, findAppResult.code || 500, findAppResult.message || 'Error finding app')

        const appData = findAppResult.data
        const appScope = appData.scopes

        const resolveSubjectResult = await processResolveRequireClaimSubject(
            appData.id,
            appData.subjectType,
            appData.pairwise,
            identifier
        )
        if (!resolveSubjectResult.status || !resolveSubjectResult.data)
            return structuredReturn(
                false,
                resolveSubjectResult.code || 500,
                resolveSubjectResult.message || 'Error resolving require claim subject'
            )

        const { resolvedSubjectId, userId, pairwisedSubjectId } = resolveSubjectResult.data
        // 用户是否已经授权过该 App
        const authorizeCheckResult = await isSubjectAuthorizedThisApp(appId, appData.subjectType, resolvedSubjectId)

        if (!authorizeCheckResult.status || authorizeCheckResult.data === undefined)
            return structuredReturn(false, 500, 'Error checking subject authorization status')

        if (!authorizeCheckResult.data?.authorized)
            return structuredReturn(false, 403, 'Subject has not authorized this app')

        // 开始处理
        switch (requiredClaims) {
            case 'email': {
                // 检查权限
                if (!AppIdentityScopeHelper.has(appScope, 'passport:identity:email'))
                    return structuredReturn(false, 403, 'Subject has not authorized this app to access email')

                const findUserResult = await findUser('id', userId)
                if (!findUserResult.status || !findUserResult.data)
                    return structuredReturn(
                        false,
                        findUserResult.code || 500,
                        findUserResult.message || 'Error finding user'
                    )

                return structuredReturn(true, 200, 'Email fetched successfully', { email: findUserResult.data.email })
            }
            case 'real_id': {
                // 检查权限
                if (!AppIdentityScopeHelper.has(appScope, 'passport:identity:real_id'))
                    return structuredReturn(false, 403, 'Subject has not authorized this app to access realId')

                // 记录高危安全审计日志
                AuditService.recordSecurityLog({
                    action: 'security.oauth.resolveRealId',
                    details: {
                        appId,
                        subjectType: appData.subjectType,
                        originalSubjectId: resolvedSubjectId,
                        pairwiseSubjectId: pairwisedSubjectId
                    }
                })

                // 返回真实 Id
                return structuredReturn(true, 200, 'Real ID fetched successfully', {
                    realId: resolvedSubjectId
                })
            }
            default:
                return structuredReturn(false, 400, 'Invalid required claim specified')
        }
    } catch (error) {
        return serviceErrorHandler(error, 'processor/app', 'Error processing app introspect require')
    }
}
