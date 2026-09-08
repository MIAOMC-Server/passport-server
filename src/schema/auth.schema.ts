import { z } from 'zod'

export const authRegistrationRequestSchema = z.object({
    data: z.object({
        // 已删去 自定义 Username 先前调用方可通过 $Username 来查找
        // username: z.string().min(2).max(32).trim().optional(),
        email: z.email().max(64).trim().toLowerCase(),
        password: z.string().min(8).max(64).regex(/^\S+$/, 'Password must not contain spaces')
    }),
    otp: z.string().max(16).optional()
})

export type AuthRegistrationRequest = z.infer<typeof authRegistrationRequestSchema>
export type AuthRegistrationData = AuthRegistrationRequest['data']

export const AuthLoginRequestSchema = z.object({
    identifier: z.string().min(1).max(64).trim(),
    password: z.string().min(8).max(64).regex(/^\S+$/, 'Password must not contain spaces')
})

export type AuthLoginRequest = z.infer<typeof AuthLoginRequestSchema>

export const AuthLogoutRequestSchema = z.object({
    all: z.boolean().optional()
})

export type AuthLogoutRequest = z.infer<typeof AuthLogoutRequestSchema>

export const authFindPasswordRequestSchema = z.object({
    identifier: z.enum(['email', 'username']),
    value: z.string().min(1).max(64).trim().toLowerCase(),
    new_password: z.string().min(8).max(64).regex(/^\S+$/, 'Password must not contain spaces'),
    otp: z.string().max(16).optional()
})

export type AuthFindPasswordRequest = z.infer<typeof authFindPasswordRequestSchema>

export const authElevateSessionRequestSchema = z.object({
    password: z.string().min(8).max(64).regex(/^\S+$/, 'Password must not contain spaces')
})

export type AuthElevateSessionRequest = z.infer<typeof authElevateSessionRequestSchema>
