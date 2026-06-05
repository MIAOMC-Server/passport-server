import { Profile } from '@generated/prisma/browser'
import { processProfileSelect } from '@processor/auth.processor'
import { processProfileAuthorizeApp, processProfileSelectFetchList } from '@processor/profile.processor'
import {
    ProfileAuthorizeAppRequest,
    ProfileChangePrimaryRequest,
    ProfileIdParams,
    ProfileSelectFetchListRequest,
    ProfileSelectRequest
} from '@schema/profile.schema'
import { PassportGuard } from '@service/passportguard.service'
import { findProfileListByUser, findProfileWithPlayer, transferPrimaryProfile } from '@service/profile.service'
import { omitDeepKeys, structuredResponse } from '@util/common.util'
import { controllerErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

export const fetchProfileHandler = async (req: FastifyRequest<{ Params: ProfileIdParams }>, reply: FastifyReply) => {
    logger.debug('controller/profile', 'Received profile fetch request', {
        url: req.url,
        method: req.method,
        profileId: req.params.profile_id
    })

    const { session } = req
    if (!session || !session.data) return reply.status(401).send(structuredResponse(false, 401, 'Request Unauthorized'))

    if (!req.params.profile_id)
        return reply.status(400).send(structuredResponse(false, 400, 'Invalid Request: Missing profile ID'))

    const profileId = req.params.profile_id
    try {
        const findResult = await findProfileWithPlayer(profileId)
        if (!findResult.status || !findResult.data)
            return reply
                .status(findResult.code || 500)
                .send(structuredResponse(false, findResult.code || 500, 'Failed to fetch profile'))

        if (findResult.data.userId !== session.data.userId) {
            PassportGuard.count('user.profile.readThatNotBelongToUser')
            return reply.status(403).send(structuredResponse(false, 403, 'Forbidden: Profile does not belong to user'))
        }

        const excluded = ['updatedAt', 'deletedAt'] as const satisfies readonly (keyof Profile)[]
        const safeProfile = omitDeepKeys(findResult.data, excluded)
        return reply.send(structuredResponse(true, 200, 'Profile fetched successfully', safeProfile))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/profile', 'Error processing profile fetch request', reply)
    }
}

export const fetchProfileListHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('controller/profile', 'Received profile list fetch request', { url: req.url, method: req.method })

    const { session } = req
    if (!session || !session.data) return reply.status(401).send(structuredResponse(false, 401, 'Request Unauthorized'))

    const userId = session.data.userId

    try {
        const findResult = await findProfileListByUser(userId)
        if (!findResult.status || !findResult.data)
            return reply
                .status(findResult.code || 500)
                .send(structuredResponse(false, findResult.code || 500, 'Failed to fetch profile list'))

        const excluded = ['updatedAt', 'deletedAt'] as const satisfies readonly (keyof Profile)[]
        const safeProfiles = findResult.data.map((profile) => omitDeepKeys(profile, excluded))

        return reply.send(structuredResponse(true, 200, 'Profile list fetched successfully', safeProfiles))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/profile', 'Error processing profile list fetch request', reply)
    }
}

export const changePrimaryProfileHandler = async (
    req: FastifyRequest<{ Body: ProfileChangePrimaryRequest }>,
    reply: FastifyReply
) => {
    logger.debug('controller/profile', 'Received change primary profile request', {
        url: req.url,
        method: req.method
    })

    const { session } = req
    if (!session || !session.data) return reply.status(401).send(structuredResponse(false, 401, 'Request Unauthorized'))

    const userId = session.data.userId
    const profileId = req.body.profile_id

    if (!profileId) return reply.status(400).send(structuredResponse(false, 400, 'Invalid Request: Missing profile ID'))

    try {
        const changeResult = await transferPrimaryProfile(userId, profileId)
        if (!changeResult.status)
            return reply
                .status(changeResult.code || 500)
                .send(
                    structuredResponse(
                        false,
                        changeResult.code || 500,
                        changeResult.message || 'Failed to change primary profile'
                    )
                )

        return reply.send(structuredResponse(true, 200, 'Primary profile changed successfully'))
    } catch (error) {
        return controllerErrorHandler(
            error,
            'controller/profile',
            'Error processing change primary profile request',
            reply
        )
    }
}

export const profileAuthorizeAppHandler = async (
    req: FastifyRequest<{ Body: ProfileAuthorizeAppRequest }>,
    reply: FastifyReply
) => {
    logger.debug('controller/profile', 'Received app authorization request', { url: req.url, method: req.method })
    const { session } = req
    if (!session || !session.data) return reply.status(401).send(structuredResponse(false, 401, 'Request Unauthorized'))

    const { profile_id, ticket } = req.body
    if (!profile_id || !ticket)
        return reply.status(400).send(structuredResponse(false, 400, 'Invalid Request: Missing profile ID or ticket'))
    const redirectTo = req.body.redirect_url
    try {
        // 这里直接调用 service 层的授权函数，service 层会处理重复授权的情况
        const authResult = await processProfileAuthorizeApp(ticket, profile_id, session.data)
        if (!authResult.status)
            return reply
                .status(authResult.code || 500)
                .send(structuredResponse(false, authResult.code || 500, authResult.message))

        return reply.send(
            structuredResponse(
                true,
                200,
                'Profile authorized for app successfully',
                redirectTo
                    ? {
                          redirect_url: redirectTo
                      }
                    : undefined
            )
        )
    } catch (error) {
        return controllerErrorHandler(
            error,
            'controller/profile',
            'Error processing profile app authorization request',
            reply
        )
    }
}

export const selectProfileHandler = async (
    req: FastifyRequest<{ Body: ProfileSelectRequest }>,
    reply: FastifyReply
) => {
    logger.debug('controller/profile', 'Select profile handler triggered', { url: req.url, method: req.method })

    const { ticket, profile_id } = req.body

    // 检查凭据完整性：没有 Session 不允许消费 Ticket，防止未登录用户滥用 Ticket 进行 Profile 选择
    const userId = req.session?.data?.userId
    if (!ticket || !profile_id) return reply.status(400).send(structuredResponse(false, 400, 'Missing required fields'))
    if (!userId) return reply.status(401).send(structuredResponse(false, 401, 'Unauthorized Request'))

    try {
        const selectResult = await processProfileSelect(userId, profile_id, ticket)
        if (!selectResult.status || !selectResult.data)
            return reply
                .status(selectResult.code || 500)
                .send(
                    structuredResponse(
                        false,
                        500,
                        selectResult.message || 'Failed to select profile',
                        selectResult.data
                    )
                )
        let finalData = null

        if ('redirect' in selectResult.data && selectResult.data.redirect)
            finalData = {
                redirect: selectResult.data.redirect
            }

        if ('notAuthorized' in selectResult.data && selectResult.data.notAuthorized)
            finalData = {
                not_authorized: selectResult.data.notAuthorized
            }

        // 返回包含重定向 URL 的 JSON 响应，交由前端执行跳转
        return reply.status(200).send(structuredResponse(true, 200, 'Profile selected successfully', finalData))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/auth', 'Error processing profile selection', reply)
    }
}

export const selectProfileFetchListHandler = async (
    req: FastifyRequest<{ Querystring: ProfileSelectFetchListRequest }>,
    reply: FastifyReply
) => {
    logger.debug('controller/profile', 'Select profile fetch list handler triggered', {
        url: req.url,
        method: req.method
    })

    const { session } = req
    if (!session || !session.data) return reply.status(401).send(structuredResponse(false, 401, 'Unauthorized Request'))

    try {
        const processResult = await processProfileSelectFetchList(session.data, req.query.ticket)
        if (!processResult.status)
            return reply
                .status(processResult.code || 500)
                .send(structuredResponse(false, processResult.code || 500, processResult.message))

        return reply.send(structuredResponse(true, 200, 'Profile list fetched successfully', processResult.data))
    } catch (error) {
        return controllerErrorHandler(
            error,
            'controller/profile',
            'Error processing profile selection list fetch',
            reply
        )
    }
}
