import { z } from 'zod'

export const verifierQuerySchema = z.object({
    data: z.string().max(65536),
    hash: z.string().length(64)
})

export type VerifierQuery = z.infer<typeof verifierQuerySchema>
