import { processReadCurrent, processUserUpdate, ProcessUserUpdatePatch } from '@processor/user.processor'
import { UserSettingsRequest } from '@schema/user.schema'
import { structuredResponse } from '@util/common.util'
import { controllerErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

export const fetchCurrentProfileHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('controller/user', 'Received current profile fetch request', { url: req.url, method: req.method })

    try {
        const { session } = req
        if (!session || !session.data)
            return reply.status(401).send(structuredResponse(false, 401, 'Request Unauthorized'))
        const processResult = await processReadCurrent(session.data)
        if (!processResult.status || !processResult.data)
            return reply
                .status(processResult.code || 500)
                .send(structuredResponse(false, processResult.code || 500, 'Failed to fetch current profile'))

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'Current profile fetched successfully', processResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/user', 'Error processing current profile fetch request', reply)
    }
}

export const updateUserHandler = async (req: FastifyRequest<{ Body: UserSettingsRequest }>, reply: FastifyReply) => {
    logger.debug('controller/user', 'Update user handler triggered', { url: req.url, method: req.method })

    const { session } = req

    if (!session || !session.data || !session.data.userId)
        return reply.status(401).send(structuredResponse(false, 401, 'Unauthorized Request'))

    const { updates, credentials } = req.body

    const allowedToUpdate = ['email', 'password', 'display_name'] as const
    const updateEntries = updates ? Object.entries(updates).filter(([, v]) => v !== undefined) : []
    const validEntries = updateEntries.filter(([key]) =>
        allowedToUpdate.includes(key as (typeof allowedToUpdate)[number])
    )

    if (validEntries.length === 0 || validEntries.length > 1)
        return reply.status(400).send(structuredResponse(false, 400, 'Invalid update fields provided'))

    const patch: ProcessUserUpdatePatch = {
        ...(updates?.email && { email: updates.email }),
        ...(updates?.password && { password: updates.password }),
        ...(updates?.display_name && { displayName: updates.display_name })
    }

    try {
        const processResult = await processUserUpdate(session.data.userId, patch, credentials)
        if (!processResult.status || !processResult.data)
            return reply
                .status(processResult.code || 500)
                .send(structuredResponse(false, processResult.code || 500, 'Failed to update user'))

        if ('sentOTP' in processResult.data && processResult.data.sentOTP) {
            return reply.status(202).send(
                structuredResponse(true, 202, 'OTP sent successfully. Please check your email.', {
                    sentOTP: true
                })
            )
        }

        return reply.status(200).send(structuredResponse(true, 200, 'User updated successfully', processResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/user', 'Error processing user update request', reply)
    }
}
