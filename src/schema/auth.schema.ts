import { z } from 'zod'

export const userRegistrationSchema = z.object({
    data: z.object({
        username: z.string().optional(),
        email: z.email(),
        password: z.string()
    }),
    OTP: z.string().optional()
})

export type UserRegistration = z.infer<typeof userRegistrationSchema>
export type UserRegistrationData = UserRegistration['data']

export const userLoginSchema = z.object({
    identifier: z.string(),
    password: z.string()
})

export type UserLogin = z.infer<typeof userLoginSchema>

export const profileSelectRequestSchema = z.object({
    profile_id: z.string()
})

export type ProfileSelectRequest = z.infer<typeof profileSelectRequestSchema>

export const userLogoutSchema = z.object({
    logoutAll: z.boolean().optional(),
    includeCurrent: z.boolean().optional()
})

export type UserLogout = z.infer<typeof userLogoutSchema>

export const userSettingsSchema = z
    .object({
        updates: z
            .object({
                email: z.email().optional(),
                password: z.string().optional(),
                display_name: z.string().min(1).optional()
            })
            .strict()
            .optional(),
        credentials: z
            .object({
                OTP: z.string().optional(),
                password: z.string().optional()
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

export type UserSettings = z.infer<typeof userSettingsSchema>
