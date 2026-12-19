import z from 'zod'

// ============================================================
// GET /api/v1/site/configs
// ============================================================

export const sitePublicConfigsResponseSchema = z.object({
    brand: z.object({
        title: z.string(),
        description: z.string(),
        logo_url: z.string(),
        announcement: z.string()
    }),
    landing: z.object({
        hero_subtitle: z.string(),
        hero_title: z.string(),
        hero_description: z.string()
    }),
    account: z.object({
        allow_registration_directly: z.boolean()
    })
})

export type SitePublicConfigsResponse = z.infer<typeof sitePublicConfigsResponseSchema>
