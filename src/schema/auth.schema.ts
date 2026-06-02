import { z } from 'zod'

export const authRegistrationRequestSchema = z.object({
    data: z.object({
        username: z.string().length(32).optional(),
        email: z.email().length(64),
        password: z.string().length(128)
    }),
    OTP: z.string().length(16).optional()
})

export type AuthRegistrationRequest = z.infer<typeof authRegistrationRequestSchema>
export type AuthRegistrationData = AuthRegistrationRequest['data']

export const AuthLoginRequestSchema = z.object({
    identifier: z.string().length(64),
    password: z.string().length(128)
})

export type AuthLoginRequest = z.infer<typeof AuthLoginRequestSchema>

export const AuthLogoutRequestSchema = z.object({
    all: z.boolean().optional()
})

export type AuthLogoutRequest = z.infer<typeof AuthLogoutRequestSchema>

export const authFindPasswordRequestSchema = z.object({
    identifier: z.enum(['email', 'username']),
    value: z.string().length(64),
    newPasswd: z.string().length(128),
    OTP: z.string().length(16).optional()
})

export type AuthFindPasswordRequest = z.infer<typeof authFindPasswordRequestSchema>

export const authElevateSessionRequestSchema = z.object({
    password: z.string().length(128)
})

export type AuthElevateSessionRequest = z.infer<typeof authElevateSessionRequestSchema>
