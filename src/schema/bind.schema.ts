import { z } from 'zod'

export const bindPlayerRequestSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('new'),
        player: z.object({
            uuid: z.uuid(),
            name: z.string().min(1).max(32)
        }),
        args: z.object({
            email: z.email().toLowerCase(),
            password: z.string().min(8).max(64),
            OTP: z.string().max(16).optional()
        })
    }),
    z.object({
        type: z.literal('existing'),
        player: z.object({
            uuid: z.uuid(),
            name: z.string().min(1).max(32)
        }),
        args: z.object({
            identifier: z.string().min(1).max(64).toLowerCase(),
            password: z.string().min(8).max(64)
        })
    })
])

export type BindPlayerRequest = z.infer<typeof bindPlayerRequestSchema>
