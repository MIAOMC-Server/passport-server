import { selectProfileHandler } from '@controller/auth.controller'
import {
    changePrimaryProfileHandler,
    fetchProfileHandler,
    fetchProfileListHandler
} from '@controller/profile.controller'
import { sessionHook } from '@plugin/hook/session.hook'
import { authSelectProfileResponseSchema } from '@schema/api/auth/response.schema'
import { profileChangePrimaryRequestSchema, profileIdParamsSchema } from '@schema/profile.schema'
import { FastifyInstance, FastifyPluginOptions } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'

// Router: /profile/*
export const profileRouter = async (fastify: FastifyInstance, _options: FastifyPluginOptions) => {
    const router = fastify.withTypeProvider<ZodTypeProvider>()

    router.addHook('preHandler', sessionHook)

    router.get('/list', fetchProfileListHandler)
    router.get('/id/:profile_id', { schema: { params: profileIdParamsSchema } }, fetchProfileHandler)

    router.patch('/set-primary', { schema: { body: profileChangePrimaryRequestSchema } }, changePrimaryProfileHandler)

    // Profile 选择接口，需要提供 Ticket
    router.post('/select', { schema: { body: authSelectProfileResponseSchema } }, selectProfileHandler)
}
