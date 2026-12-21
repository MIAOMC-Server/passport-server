import { Profile } from '@generated/prisma/browser'
import { processProfileFetchList } from '@processor/profile.processor'
import { ProfileChangePrimaryRequest, ProfileIdParams } from '@schema/profile.schema'
import { AuditService } from '@service/audit.service'
import { PassportGuard } from '@service/passportguard.service'
import { findProfileWithPlayer, transferPrimaryProfile } from '@service/profile.service'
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
    // 经过 SessionRequiredHook 必然存在
    const sessionData = session!.data

    if (!req.params.profile_id)
        return reply.status(400).send(structuredResponse(false, 400, 'Invalid Request: Missing profile ID'))

    // 检查当前 Session 是否为 Primary Session，如果不是则进行额外检查，确保当前 Session 绑定的 Profile 与请求获取的 Profile 一致
    const profileId = req.params.profile_id
    if (!sessionData.isPrimary && sessionData.currentProfile?.profileId !== profileId)
        return reply
            .status(403)
            .send(structuredResponse(false, 403, 'Forbidden: Cannot fetch profile with secondary session'))

    try {
        const findResult = await findProfileWithPlayer(profileId)
        if (!findResult.status || !findResult.data)
            return reply
                .status(findResult.code || 500)
                .send(structuredResponse(false, findResult.code || 500, 'Failed to fetch profile'))

        if (findResult.data.userId !== sessionData.userId) {
            PassportGuard.count('user.profile.oauth.readThatNotBelongToUser')
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.user.profile.profileThatNotBelongToUser',
                details: { userId: sessionData.userId, profileId }
            })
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
    // 经过 SessionRequiredHook 必然存在
    const sessionData = session!.data

    try {
        const findResult = await processProfileFetchList(sessionData)
        if (!findResult.status || !findResult.data)
            return reply
                .status(findResult.code || 500)
                .send(structuredResponse(false, findResult.code || 500, 'Failed to fetch profile list'))

        const excluded = ['updatedAt', 'deletedAt'] as const satisfies readonly (keyof Profile)[]

        const safeProfiles = findResult.data.profiles.map((profile) => omitDeepKeys(profile, excluded))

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
    // 经过 SessionRequiredHook 必然存在
    const userId = session!.data.userId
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
