import z from 'zod'

// ============================================================
// POST /api/v1/auth/register
// ============================================================

/** 注册成功时返回的用户数据 */
const authRegisterUserDataSchema = z.object({
    user_id: z.string(),
    username: z.string(),
    email: z.email()
})

/** 已发送 OTP 验证码 */
const authRegisterOTPSchema = z.object({
    sent_otp: z.boolean()
})

/** 注册接口返回：用户数据 或 OTP 已发送 */
export const authRegisterResponseSchema = z.union([authRegisterUserDataSchema, authRegisterOTPSchema])

export type AuthRegisterResponse = z.infer<typeof authRegisterResponseSchema>

// ============================================================
// POST /api/v1/auth/login
// ============================================================

export const authLoginResponseSchema = z.object({
    expired_at: z.number()
})

export type AuthLoginResponse = z.infer<typeof authLoginResponseSchema>

// ============================================================
// POST /api/v1/auth/logout
// ============================================================

export const authLogoutResponseSchema = z.object({
    all: z.boolean().optional()
})

export type AuthLogoutResponse = z.infer<typeof authLogoutResponseSchema>

// ============================================================
// GET /api/v1/auth/check
// ============================================================

export const authCheckResponseSchema = z.object({
    is_login: z.boolean()
})

export type AuthCheckResponse = z.infer<typeof authCheckResponseSchema>

// ============================================================
// POST /api/v1/auth/find-password
// ============================================================

export const authFindPasswordOTPSentResponseSchema = z.object({
    sent_otp: z.boolean()
})

/** 密码重置成功时 data 为 null */
export const authFindPasswordResponseSchema = z.union([authFindPasswordOTPSentResponseSchema, z.null()])

export type AuthFindPasswordResponse = z.infer<typeof authFindPasswordResponseSchema>

// ============================================================
// POST /api/v1/auth/elevate
// ============================================================

export const authElevateSessionResponseSchema = z.null()

export type AuthElevateSessionResponse = z.infer<typeof authElevateSessionResponseSchema>
