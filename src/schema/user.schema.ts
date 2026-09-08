import { z } from 'zod'

export const userSettingsRequestSchema = z
    .object({
        updates: z
            .object({
                email: z.email().trim().toLowerCase().optional(),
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
