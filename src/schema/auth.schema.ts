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
        email: z.email().optional(),
        password: z.string().optional(),
        display_name: z.string().min(1).optional(),
        displayName: z.string().min(1).optional()
    })
    .strict()
    .superRefine((data, ctx) => {
        const provided = [data.email, data.password, data.display_name, data.displayName].filter(
            (value) => typeof value === 'string'
        ).length

        if (provided === 0) {
            ctx.addIssue({
                code: 'custom',
                message: 'At least one field must be provided'
            })
            return
        }

        if (provided > 1) {
            ctx.addIssue({
                code: 'custom',
                message: 'Only one field can be updated at a time'
            })
        }
    })

export type UserSettings = z.infer<typeof userSettingsSchema>
