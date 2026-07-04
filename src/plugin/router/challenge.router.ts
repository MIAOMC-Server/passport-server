import { getChallengeRequirement, verifyChallengeHandler } from '@controller/challenge.controller'
import { FastifyRateLimitOptions } from '@fastify/rate-limit'
import { challengeAnswerRequestSchema } from '@schema/challenge.schema'
import { FastifyInstance, FastifyPluginOptions, RouteShorthandOptions } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'

// Router: /challenge/*
export const challengeRouter = async (fastify: FastifyInstance, _options: FastifyPluginOptions) => {
    const router = fastify.withTypeProvider<ZodTypeProvider>()

    const rateLimitConfig = {
        max: 32,
        timeWindow: '1 minute'
    } satisfies FastifyRateLimitOptions

    const finalConfig = {
        config: { rateLimit: rateLimitConfig }
    } satisfies RouteShorthandOptions

    // challenge 接口自身不走 challenge 校验
    router.register(async (router) => {
        router.addHook('onRequest', async (req) => {
            req.challenge = { enabled: false }
        })

        router.get('/', finalConfig, getChallengeRequirement)
        router.post(
            '/',
            {
                schema: { body: challengeAnswerRequestSchema },
                ...finalConfig
            },
            verifyChallengeHandler
        )
    })
}
