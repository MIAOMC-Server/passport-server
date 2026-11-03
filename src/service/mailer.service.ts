import { buildCacheKey } from '@passport-types/cache.type'
import type { MailAction, MailPayload, NotificationMailAction, OTPMailAction } from '@passport-types/mail.type'
import { MAIL_ACTIONS_CONFIG } from '@passport-types/mail.type'
import { cache } from '@repo/cache.repo'
import emailTemplates from '@template/mailTemplates'
import { generateHex, isEmail, structuredReturn } from '@util/common.util'
import { appConfig } from '@util/getConfig.util'
import { logger } from '@util/logger.util'
import nodemailer from 'nodemailer'

const transportConfig = {
    host: appConfig('SMTP_HOST', 'string', '') as string,
    port: appConfig('SMTP_PORT', 'number', 465) as number,
    auth: {
        user: appConfig('SMTP_USER', 'string', 'user@example.com') as string,
        pass: appConfig('SMTP_PASSWD', 'string', 'password') as string
    },
    secure: true,
    requireTLS: false
}

const mailSenderName = appConfig('SMTP_SENDER_NAME', 'string', 'Passport')

const mailSecureConfig = (appConfig('SMTP_SECURE', 'string', 'none') as string).toLowerCase()

if (mailSecureConfig === 'none') {
    transportConfig.secure = false
    logger.warn(
        'util/mailer',
        'APP_SMTP_SECURE is currently NONE !\nSMTP connection is not secure, please make sure APP_SMTP_SECURE is TLS or SSL'
    )
} else if (mailSecureConfig === 'tls') {
    transportConfig.requireTLS = true
    transportConfig.secure = false
}

const transporter = nodemailer.createTransport(transportConfig)

transporter.verify((error) => {
    if (error) {
        logger.error('util/mailer', 'SMTP Connection Error', error)
    } else {
        logger.info('util/mailer', 'SMTP Server is ready to take our messages')
    }
})

export const sendEmail = async (to: string, subject: string, html: string, skipCooldown: boolean = false) => {
    try {
        const sendCooldown = await cache.insertCache(buildCacheKey('mail.cooldown', { email: to }), true, 15, true)
        if (!sendCooldown && !skipCooldown) return structuredReturn(false, 429, 'Too many requests')

        const result = await transporter.sendMail({
            to,
            from: `"${mailSenderName}" <${transportConfig.auth.user}>`,
            subject,
            html
        })

        if (result.accepted && result.accepted.length > 0)
            return structuredReturn(true, 200, 'Email was sent successfully', result)

        return structuredReturn(false, 500, 'Internal error')
    } catch (err) {
        logger.error('util/mailer', 'Failed to send emails', err)
        return structuredReturn(false, 500, 'Failed to send email')
    }
}

// 根据 Action 获取配置（返回 payload）
const getMailActionConfig = <T extends MailAction>(action: T): MailPayload<T> | null => {
    const parts = action.split('.')
    let current: Record<string, unknown> = MAIL_ACTIONS_CONFIG as Record<string, unknown>
    for (const part of parts) {
        if (current[part] === undefined) return null
        current = current[part] as Record<string, unknown>
    }
    return (current as { payload?: MailPayload<T> })?.payload ?? null
}

export const isEmailCanSend = async (email: string, action?: MailAction) => {
    try {
        const emailCheck = isEmail(email)
        if (!emailCheck.status) return structuredReturn(false, 400, 'Invalid Email')

        // 检查是否使用全局冷却
        if (action) {
            const config = getMailActionConfig(action)
            if (config?.useGlobalCooldown) {
                const emailCoolingDown = await cache.readCache<boolean>(buildCacheKey('mail.cooldown', { email }))
                if (emailCoolingDown) return structuredReturn(false, 429, 'Too many requests')
            }
        } else {
            // 默认检查全局冷却（向后兼容）
            const emailCoolingDown = await cache.readCache<boolean>(buildCacheKey('mail.cooldown', { email }))
            if (emailCoolingDown) return structuredReturn(false, 429, 'Too many requests')
        }

        return structuredReturn(true, 200, 'Email can be sent')
    } catch (err) {
        logger.error('util/mailer', 'Failed to check email sending status', err)
        return structuredReturn(false, 500, 'Failed to check email sending status')
    }
}

// OTP Action 中文映射（从配置中获取）
const getOTPActionLabel = (action: OTPMailAction): string => {
    const config = getMailActionConfig(action)
    return config?.lang.zh ?? '未知操作'
}

export const sendOTPEmail = async (to: string, action: OTPMailAction, expireMinute: number, OTPLength: number = 4) => {
    logger.debug('util/mailer', 'Sending OTP email', { to, action, expireMinute, OTPLength })
    try {
        const sendCheck = await isEmailCanSend(to, action)
        if (!sendCheck.status) return structuredReturn(false, sendCheck.code, sendCheck.message)

        const { status: otpStatus, data: OTP } = generateHex(OTPLength)
        if (!otpStatus || !OTP) return structuredReturn(false, 500, 'Failed to generate OTP')

        const cacheResult = await cache.insertCache(
            buildCacheKey('mail.otp', { email: to, action }),
            OTP,
            expireMinute * 60
        )
        if (!cacheResult) return structuredReturn(false, 500, 'Failed to cache OTP')

        const sendResult = await sendEmail(
            to,
            '【MIAOMC】验证你的操作',
            emailTemplates.verificationEmail({ action: getOTPActionLabel(action), OTP, expireMinute })
        )
        if (!sendResult.status)
            return structuredReturn(false, sendResult.code || 500, sendResult.message || 'Internal error')

        return structuredReturn(true, 200, 'OTP email sent successfully')
    } catch (err) {
        logger.error('util/mailer', 'Failed to send OTP email', err)
        return structuredReturn(false, 500, 'Failed to send OTP email')
    }
}

export const verifyOTP = async (to: string, action: OTPMailAction, OTP: string) => {
    logger.debug('util/mailer', 'Verifying OTP email', { to, action })
    try {
        const cachedOTP = await cache.readCache<string>(buildCacheKey('mail.otp', { email: to, action }))
        if (!cachedOTP) return structuredReturn(false, 400, 'OTP is invalid or has expired, please request a new one')

        // 后期可以考虑使用 increment 来限制尝试次数，防止竟态
        if (cachedOTP !== OTP) {
            const cacheAttemptsKey = buildCacheKey('mail.otpAttempts', { email: to, action })
            const current = await cache.readCache<number>(cacheAttemptsKey)
            if (!current) {
                await cache.insertCache(cacheAttemptsKey, 1, 15 * 60)
            } else {
                const attempts = current + 1
                await cache.updateCache(cacheAttemptsKey, attempts, 15 * 60)
                if (attempts >= 6) {
                    await cache.removeCache(buildCacheKey('mail.otp', { email: to, action }))
                    await cache.removeCache(cacheAttemptsKey)
                    return structuredReturn(false, 400, 'OTP is invalid or has expired, please request a new one')
                }
            }
            return structuredReturn(false, 400, 'OTP is incorrect')
        }

        await cache.removeCache(buildCacheKey('mail.otp', { email: to, action }))
        await cache.removeCache(buildCacheKey('mail.otpAttempts', { email: to, action }))

        return structuredReturn(true, 200, 'OTP verified successfully')
    } catch (err) {
        logger.error('util/mailer', 'Failed to verify OTP email', err)
        return structuredReturn(false, 500, 'Failed to verify OTP email')
    }
}

// Notification Action 中文映射（从配置中获取）
const getNotificationActionLabel = (action: NotificationMailAction): string => {
    const config = getMailActionConfig(action)
    return config?.lang.zh ?? '未知操作'
}

export const sendNotificationEmail = async (to: string, action: NotificationMailAction, ...args: unknown[]) => {
    logger.debug('util/mailer', 'Sending notification email', { to, action, args })
    try {
        const label = getNotificationActionLabel(action)
        const sendResult = await sendEmail(
            to,
            `【MIAOMC】${label}通知`,
            emailTemplates.notificationEmail({
                title: label,
                message: `我们检测到您的账户有以下操作：${label}，如果是您本人操作，请忽略此邮件；如果不是您本人操作，请立即联系MIAOMC Support。`
            })
        )
        if (!sendResult.status)
            return structuredReturn(false, sendResult.code || 500, sendResult.message || 'Internal error')

        return structuredReturn(true, 200, 'Notification email sent successfully')
    } catch (err) {
        logger.error('util/mailer', 'Failed to send notification email', err)
        return structuredReturn(false, 500, 'Failed to send notification email')
    }
}
