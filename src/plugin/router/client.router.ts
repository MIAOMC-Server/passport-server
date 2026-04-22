// 正逐步废弃 client router，后续将转移到 app router。

import { introspectExchangeHandler, ticketRedeemHandler } from '@controller/client.controller'
import { clientHook } from '@plugin/hook/client.hook'
import { introspectExchangeSchema } from '@schema/client.schema'
import { FastifyInstance, FastifyPluginOptions } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'
import z from 'zod'

// Router: /client/*
export const clientRouter = async (fastify: FastifyInstance, _options: FastifyPluginOptions) => {
    const router = fastify.withTypeProvider<ZodTypeProvider>()

    router.addHook('preHandler', clientHook)
    router.post('/token/exchange', { schema: { body: introspectExchangeSchema } }, introspectExchangeHandler)
    router.post('/ticket/redeem', { schema: { body: { ticket: z.string() } } }, ticketRedeemHandler)
}
