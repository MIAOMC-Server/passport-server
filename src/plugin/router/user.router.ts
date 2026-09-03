import { fetchCurrentProfileHandler, updateUserHandler } from '@controller/user.controller'
import { sessionHook } from '@plugin/hook/session.hook'
import { sessionRequiredHook } from '@plugin/hook/sessionRequired.hook'
import { userSettingsRequestSchema } from '@schema/user.schema'
import { FastifyInstance, FastifyPluginAsync, FastifyPluginOptions } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'

// Router: /user/*
export const userRouter: FastifyPluginAsync = async (fastify: FastifyInstance, _options: FastifyPluginOptions) => {
    const router = fastify.withTypeProvider<ZodTypeProvider>()

    // 该 Hook 会在 req 对象上挂载 req.session 属性
    router.addHook('preHandler', sessionHook)
    router.addHook('preHandler', sessionRequiredHook)

    router.get('/me', fetchCurrentProfileHandler)

    router.patch('/settings', { schema: { body: userSettingsRequestSchema } }, updateUserHandler)
}
