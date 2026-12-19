import { emailInputSchema } from '@schema/common.schema'
import { z } from 'zod'

export const userSettingsRequestSchema = z
    .object({
        updates: z
            .object({
                email: emailInputSchema.optional(),
                password: z.string().min(8).max(64).regex(/^\S*$/, 'Password must not contain spaces').optional(),
                display_name: z.string().min(1).trim().optional()
            })
            .strict()
            .optional(),
        credentials: z
            .object({
                OTP: z.string().optional(),
                password: z.string().min(8).max(64).regex(/^\S*$/, 'Password must not contain spaces').optional()
            })
            .optional()
    })
    .superRefine((data, ctx) => {
        const updateKeys = data.updates ? Object.values(data.updates).filter((v) => v !== undefined).length : 0

        const credentialKeys = data.credentials
            ? Object.values(data.credentials).filter((v) => v !== undefined).length
            : 0

        if (updateKeys === 0 && credentialKeys === 0) {
            ctx.addIssue({
                code: 'custom',
                message: 'At least one field must be provided'
            })
            return
        }

        if (updateKeys > 1) {
            ctx.addIssue({
                code: 'custom',
                message: 'Only one field can be updated at a time'
            })
        }
    })

export type UserSettingsRequest = z.infer<typeof userSettingsRequestSchema>

export const userRevokeAuthorizedAppRequestSchema = z.object({
    app_id: z.string().min(1).max(128),
    subject_type: z.enum(['profile', 'user']),
    subject_id: z.string().min(1).max(128)
})

export type UserRevokeAuthorizedAppRequest = z.infer<typeof userRevokeAuthorizedAppRequestSchema>

export const userActivitiesQuerySchema = z.object({
    offset: z.coerce.number().int().min(0).max(256).default(0),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional()
})

export type UserActivitiesQuery = z.infer<typeof userActivitiesQuerySchema>
