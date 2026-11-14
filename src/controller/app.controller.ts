import { AppScope } from '@passport-types/appScopes.type'
import { processAppCreate, processAppDelete, processAppTransfer } from '@processor/app.processor'
import { UpdateAppParams } from '@repo/app.repo'
import { AppCreateRequest, AppDeleteRequest, AppEditRequest, AppTransferRequest } from '@schema/app.schema'
import {
    CreateAppParams,
    editApp,
    findApp,
    findAppListByUser,
    isAppBelongToUser,
    rotateAppSecret
} from '@service/app.service'
import { AppIdentityScopeHelper } from '@util/appScopeHelper.util'
import { normalizeCallbackUrls, structuredResponse } from '@util/common.util'
import { controllerErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

export const createAppHandler = async (req: FastifyRequest<{ Body: AppCreateRequest }>, reply: FastifyReply) => {
    logger.debug('controller/app', 'Creating app', { url: req.url, method: req.method })

    const { session } = req
    // 经过 sessionRequiredHook 必然存在
    const sessionData = session!.data

    if (!req.body.name || !req.body.url || !req.body.description)
        return reply.status(400).send(structuredResponse(false, 400, 'Name, URL and Description are required'))

    if (req.body.scopes) {
        const verifyScopesResult = AppIdentityScopeHelper.verify(req.body.scopes)
        if (!verifyScopesResult)
            return reply.status(400).send(structuredResponse(false, 400, 'Invalid scopes provided'))
    }

    const appScopes = (req.body.scopes as AppScope[]) || []

    const callbackUrls = req.body.callback_urls || []

    const appData = {
        name: req.body.name.trim(),
        subjectType: req.body.subject_type,
        description: req.body.description.trim() ?? '',
        url: req.body.url.trim(),
        iconURL: req.body.icon_url?.trim(),
        pairwise: req.body.pairwise ?? true,
        scopes: appScopes,
        callbackUrls
    } satisfies CreateAppParams

    try {
        const processResult = await processAppCreate(sessionData, appData)
        if (!processResult.status || !processResult.data) {
            return reply
                .status(processResult.code || 500)
                .send(structuredResponse(false, processResult.code || 500, processResult.message))
        }

        return reply.status(201).send(structuredResponse(true, 201, 'App created successfully', processResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error creating app', reply)
    }
}

export const listAppHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('controller/app', 'Listing apps', { url: req.url, method: req.method })

    const { session } = req
    // 经过 sessionRequiredHook 必然存在
    const sessionData = session!.data

    try {
        // 正常只允许创建5个应用，所以默认20条已经足够了，暂时不提供分页参数
        const findResult = await findAppListByUser(sessionData.userId, 0, 20)
        if (!findResult.status || !findResult.data)
            return reply
                .status(findResult.code || 500)
                .send(structuredResponse(false, findResult.code || 500, findResult.message))

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'Apps listed successfully', { apps: findResult.data }))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error listing apps', reply)
    }
}

export const appEditHandler = async (
    req: FastifyRequest<{ Body: AppEditRequest; Params: { appId: string } }>,
    reply: FastifyReply
) => {
    logger.debug('controller/app', 'Editing app', { url: req.url, method: req.method })

    const { session } = req
    // 经过 sessionRequiredHook 必然存在
    const sessionData = session!.data

    const { appId } = req.params
    if (!appId) return reply.status(400).send(structuredResponse(false, 400, 'App ID is required'))

    const patchData = req.body.app_patch
    try {
        const isAppBelongToUserResult = await isAppBelongToUser(appId, sessionData.userId)
        if (!isAppBelongToUserResult.status || !isAppBelongToUserResult.data?.isBelongToUser)
            return reply
                .status(isAppBelongToUserResult.code || 403)
                .send(structuredResponse(false, isAppBelongToUserResult.code || 403, isAppBelongToUserResult.message))

        const toCamelCaseBody = {
            name: patchData.name,
            description: patchData.description,
            appURL: patchData.app_url,
            iconURL: patchData.icon_url
        } satisfies UpdateAppParams['info']

        let normalizedCallbackUrls: string[] | undefined
        if (patchData.callback_urls) {
            const normalizeResult = normalizeCallbackUrls(patchData.callback_urls)
            if (!normalizeResult.status)
                return reply.status(400).send(structuredResponse(false, 400, 'Invalid callback URL provided'))
            normalizedCallbackUrls = normalizeResult.data
        }

        let normalizedScopes: AppScope[] | undefined
        if (patchData.scopes) {
            const verifyScopesResult = AppIdentityScopeHelper.verify(patchData.scopes)
            if (!verifyScopesResult)
                return reply.status(400).send(structuredResponse(false, 400, 'Invalid scopes provided'))
            normalizedScopes = AppIdentityScopeHelper.normalize(patchData.scopes)
        }

        const editResult = await editApp(appId, {
            info: toCamelCaseBody,
            callbackUrls: normalizedCallbackUrls,
            ...(normalizedScopes && { scopes: normalizedScopes })
        })
        if (!editResult.status)
            return reply
                .status(editResult.code || 500)
                .send(structuredResponse(false, editResult.code || 500, editResult.message || 'Failed to edit app'))

        return reply.status(200).send(structuredResponse(true, 200, 'App edited successfully', editResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error editing app', reply)
    }
}

export const appTransferHandler = async (
    req: FastifyRequest<{ Body: AppTransferRequest; Params: { appId: string } }>,
    reply: FastifyReply
) => {
    logger.debug('controller/app', 'Transferring app ownership', { url: req.url, method: req.method })

    const { session } = req
    // 经过 sessionRequiredHook 必然存在
    const sessionData = session!.data

    const { appId } = req.params
    if (!appId) return reply.status(400).send(structuredResponse(false, 400, 'App ID is required'))

    const { target, password } = req.body
    if (!target || !password)
        return reply.status(400).send(structuredResponse(false, 400, 'Target identifier and password are required'))

    try {
        const transferResult = await processAppTransfer(sessionData, appId, target, password)
        if (!transferResult.status)
            return reply
                .status(transferResult.code || 500)
                .send(
                    structuredResponse(
                        false,
                        transferResult.code || 500,
                        transferResult.message || 'Failed to transfer app ownership'
                    )
                )

        return reply.status(200).send(structuredResponse(true, 200, 'App ownership transferred successfully'))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error transferring app ownership', reply)
    }
}

export const appRotateSecretHandler = async (
    req: FastifyRequest<{ Params: { appId: string } }>,
    reply: FastifyReply
) => {
    logger.debug('controller/app', 'Rotating app secret', { url: req.url, method: req.method })
    const { session } = req
    // 经过 sessionRequiredHook 必然存在
    const sessionData = session!.data

    const { appId } = req.params
    if (!appId) return reply.status(400).send(structuredResponse(false, 400, 'App ID is required'))

    try {
        const isAppBelongToUserResult = await isAppBelongToUser(appId, sessionData.userId)
        if (!isAppBelongToUserResult.status || !isAppBelongToUserResult.data?.isBelongToUser)
            return reply
                .status(isAppBelongToUserResult.code || 403)
                .send(structuredResponse(false, isAppBelongToUserResult.code || 403, isAppBelongToUserResult.message))

        const rotateResult = await rotateAppSecret(appId)
        if (!rotateResult.status)
            return reply
                .status(rotateResult.code || 500)
                .send(
                    structuredResponse(
                        false,
                        rotateResult.code || 500,
                        rotateResult.message || 'Failed to rotate app secret'
                    )
                )

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'App secret rotated successfully', rotateResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error rotating app secret', reply)
    }
}

export const appDeleteHandler = async (
    req: FastifyRequest<{ Body: AppDeleteRequest; Params: { appId: string } }>,
    reply: FastifyReply
) => {
    logger.debug('controller/app', 'Deleting app', { url: req.url, method: req.method })

    const { session } = req
    // 经过 sessionRequiredHook 必然存在
    const sessionData = session!.data

    const { appId } = req.params
    if (!appId) return reply.status(400).send(structuredResponse(false, 400, 'App ID is required'))

    try {
        const deleteResult = await processAppDelete(sessionData, appId, req.body?.otp)
        if (!deleteResult.status)
            return reply
                .status(deleteResult.code || 500)
                .send(
                    structuredResponse(false, deleteResult.code || 500, deleteResult.message || 'Failed to delete app')
                )

        return reply
            .status(deleteResult.code || 200)
            .send(
                structuredResponse(
                    deleteResult.status,
                    deleteResult.code || 200,
                    deleteResult.message || 'App deleted successfully',
                    deleteResult.data
                )
            )
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error deleting app', reply)
    }
}

export const readAppHandler = async (req: FastifyRequest<{ Params: { appId: string } }>, reply: FastifyReply) => {
    logger.debug('controller/app', 'Reading app info', { url: req.url, method: req.method })

    const { session } = req
    // 经过 sessionRequiredHook 必然存在
    const sessionData = session!.data

    const { appId } = req.params
    if (!appId) return reply.status(400).send(structuredResponse(false, 400, 'App ID is required'))

    try {
        const isAppOwner = await isAppBelongToUser(appId, sessionData.userId)
        if (!isAppOwner.status || !isAppOwner.data?.isBelongToUser)
            return reply
                .status(isAppOwner.code || 403)
                .send(structuredResponse(false, isAppOwner.code || 403, isAppOwner.message || 'Request Unauthorized'))

        const appResult = await findApp(appId)
        if (!appResult.status || !appResult.data)
            return reply
                .status(appResult.code || 404)
                .send(structuredResponse(false, appResult.code || 404, appResult.message || 'App not found'))

        return reply.status(200).send(structuredResponse(true, 200, 'App info retrieved successfully', appResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error reading app info', reply)
    }
}
