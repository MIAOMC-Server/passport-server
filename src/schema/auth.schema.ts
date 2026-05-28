import { z } from 'zod'

export const authRegistrationRequestSchema = z.object({
    data: z.object({
        username: z.string().optional(),
        email: z.email(),
        password: z.string()
    }),
    OTP: z.string().optional()
})

export type AuthRegistrationRequest = z.infer<typeof authRegistrationRequestSchema>
export type AuthRegistrationData = AuthRegistrationRequest['data']

export const AuthLoginRequestSchema = z.object({
    identifier: z.string(),
    password: z.string()
})

export type AuthLoginRequest = z.infer<typeof AuthLoginRequestSchema>

export const AuthLogoutRequestSchema = z.object({
    all: z.boolean().optional()
})

export type AuthLogoutRequest = z.infer<typeof AuthLogoutRequestSchema>

export const authFindPasswordRequestSchema = z.object({
    identifier: z.enum(['email', 'username']),
    value: z.string(),
    newPasswd: z.string(),
    OTP: z.string().optional()
})

export type AuthFindPasswordRequest = z.infer<typeof authFindPasswordRequestSchema>

export const authElevateSessionRequestSchema = z.object({
    password: z.string()
})

export type AuthElevateSessionRequest = z.infer<typeof authElevateSessionRequestSchema>
