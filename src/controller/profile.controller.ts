import { Player } from '@generated/prisma/browser'
import { processPlayerChangePrimary } from '@processor/player.processor'
import { AuditService } from '@service/audit.service'
import { findPlayer, findPlayerByUser } from '@service/player.service'
import { objectToSnakeCase, omitDeepKeys, structuredResponse } from '@util/common.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

export const fetchProfileHandler = async (
    req: FastifyRequest<{ Params: { profileId: string } }>,
    reply: FastifyReply
) => {
    logger.debug('controller/profile', 'Received profile fetch request', req.session?.token)
    try {
        const sessionData = req.session?.data
        if (!req.session || !sessionData)
            return reply.status(401).send(structuredResponse(false, 401, 'message.auth.profile.unauthorized'))

        if (!req.params.profileId)
            return reply.status(400).send(structuredResponse(false, 400, 'message.auth.profile.invalid_id'))

        const profileId = req.params.profileId
        const findPlayerResult = await findPlayer('uuid', profileId)

        if (!findPlayerResult.status)
            return reply
                .status(findPlayerResult.code === 404 ? 400 : 500)
                .send(
                    structuredResponse(
                        false,
                        findPlayerResult.code === 404 ? 400 : 500,
                        'message.auth.profile.error_fetching_profile'
                    )
                )

        // 检查当前 Profile 是否属于当前用户
        if (findPlayerResult.data?.userId !== sessionData.user_id)
            return reply.status(403).send(structuredResponse(false, 403, 'message.auth.profile.forbidden'))

        const excluded = ['userId', 'updatedAt', 'deletedAt'] as const satisfies readonly (keyof Player)[]
        const safeProfiles = omitDeepKeys(findPlayerResult.data, excluded)
        const toSnakeCase = objectToSnakeCase(safeProfiles)
        const playerWithStatus = {
            ...toSnakeCase,
            is_primary: findPlayerResult.data.isPrimary
        }
        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'message.auth.profile.fetched', { playerWithStatus }))
    } catch (error) {
        logger.error('controller/profile', 'Error processing profile fetch request', error)
        return reply.status(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
    }
}

export const fetchProfileListHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('controller/profile', 'Received profile fetch request', req.session?.token)
    try {
        const sessionData = req.session?.data
        if (!req.session || !sessionData)
            return reply.status(401).send(structuredResponse(false, 401, 'message.auth.profile.unauthorized'))

        const userId = sessionData.user_id
        const findResult = await findPlayerByUser(userId)

        if (!findResult.status)
            return reply
                .status(findResult.code === 404 ? 400 : 500)
                .send(
                    structuredResponse(
                        false,
                        findResult.code === 404 ? 400 : 500,
                        'message.auth.profile.error_fetching_profiles'
                    )
                )

        if (!findResult.data || findResult.data.length === 0)
            return reply
                .status(200)
                .send(structuredResponse(true, 200, 'message.auth.profile.fetched', { profiles: [] }))

        const excluded = ['userId', 'updatedAt', 'deletedAt'] as const satisfies readonly (keyof Player)[]
        const safeProfiles = findResult.data.map((profile) => omitDeepKeys(profile, excluded))
        const profileWithStatus = safeProfiles.map((profile) => ({
            ...profile
        }))
        const toSnakeCase = objectToSnakeCase(profileWithStatus)
        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'message.auth.profile.fetched', { profiles: toSnakeCase }))
    } catch (error) {
        logger.error('controller/profile', 'Error processing profile fetch request', error)
        return reply.status(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
    }
}

export const changePrimaryProfileHandler = async (
    req: FastifyRequest<{ Body: { profile_id: string } }>,
    reply: FastifyReply
) => {
    logger.debug('controller/profile', 'Received profile change primary request')
    try {
        const sessionData = req.session?.data
        if (!req.session || !sessionData)
            return reply.status(401).send(structuredResponse(false, 401, 'message.auth.profile.unauthorized'))

        const profileId = req.body.profile_id

        const changePrimaryResult = await processPlayerChangePrimary(sessionData, profileId)
        if (!changePrimaryResult.status) {
            await AuditService.recordAudit({
                action: 'player_primary_change_failed',
                details: { profileId, reason: changePrimaryResult.message || 'primary_change_failed' },
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'] || 'unknown',
                userId: sessionData.user_id,
                playerId: profileId
            })
            return reply
                .status(changePrimaryResult.code)
                .send(structuredResponse(false, 500, changePrimaryResult.message))
        }

        await AuditService.recordAudit({
            action: 'player_primary_change_success',
            details: {
                previousPrimary: changePrimaryResult.data?.previousPrimary,
                newPrimary: changePrimaryResult.data?.newPrimary
            },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'] || 'unknown',
            userId: sessionData.user_id,
            playerId: profileId
        })

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'message.auth.profile.primary_changed', changePrimaryResult.data))
    } catch (error) {
        logger.error('controller/profile', 'Error processing profile change primary request', error)
        return reply.status(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
    }
}
