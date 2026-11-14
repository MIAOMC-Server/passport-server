import {
    appDeleteHandler,
    appEditHandler,
    appRotateSecretHandler,
    appTransferHandler,
    createAppHandler,
    listAppHandler,
    readAppHandler
} from '@controller/app.controller'
import { sessionHook } from '@plugin/hook/session.hook'
import { sessionPrimaryGuardHook } from '@plugin/hook/sessionPrimaryGuard.hook'
import { sessionRequiredHook } from '@plugin/hook/sessionRequired.hook'
import {
    appCreateRequestSchema,
    appDeleteRequestSchema,
    appEditRequestSchema,
    appTransferRequestSchema
} from '@schema/app.schema'
import { FastifyInstance, FastifyPluginOptions } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'

// Router: /app/*
export const appRouter = async (fastify: FastifyInstance, _options: FastifyPluginOptions) => {
    const router = fastify.withTypeProvider<ZodTypeProvider>()

    // [用户界面路由] App 管理相关路由（需要 PrimarySession 守卫）
    router.register(async (router) => {
        router.addHook('preHandler', sessionHook)
        router.addHook('preHandler', sessionRequiredHook)
        router.addHook('preHandler', sessionPrimaryGuardHook)

        // 创建 App
        router.post('/create', { schema: { body: appCreateRequestSchema } }, createAppHandler)

        // 列出我的 App
        router.get('/list', listAppHandler)

        // App 相关操作（读取、删除、编辑、转让、轮换 secret）
        router.get('/:appId', readAppHandler)
        router.post('/:appId/delete', { schema: { body: appDeleteRequestSchema } }, appDeleteHandler)
        router.patch('/:appId/edit', { schema: { body: appEditRequestSchema } }, appEditHandler)
        router.post('/:appId/transfer', { schema: { body: appTransferRequestSchema } }, appTransferHandler)
        router.post('/:appId/rotate-secret', appRotateSecretHandler)
    })
}
