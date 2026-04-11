import z from 'zod'

const legacyBindRouteSchema = z.object({
    user: z.object({
        uid: z.string(),
        username: z.string()
    }),
    player: z.object({
        player_uuid: z.string(),
        player_name: z.string()
    })
})

const currentBindRouteSchema = z.object({
    uuid: z.string(),
    player_name: z.string(),
    role: z.string(),
    is_primary: z.boolean(),
    user_id: z.string()
})

export const bindRouteSchema = z.union([legacyBindRouteSchema, currentBindRouteSchema])

export type BindResponseData = z.infer<typeof bindRouteSchema>
