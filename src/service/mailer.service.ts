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

export const sendEmail = async (to: string, subject: string, html: string, ignoreCooldown: boolean = false) => {
    const sendCheck = await isEmailCanSend(to)
    if (!sendCheck.status && !ignoreCooldown) return structuredReturn(false, sendCheck.code, sendCheck.message)

    try {
        await cache.insertCache(`mail:cooldown:${to.toLowerCase()}`, true, 30)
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

export const isEmailCanSend = async (email: string) => {
    try {
        const emailCheck = isEmail(email)
        if (!emailCheck.status) return structuredReturn(false, 400, 'Invalid Email')

        const emailCoolingDown = await cache.readCache<boolean>(`mail:cooldown:${email.toLowerCase()}`)
        if (emailCoolingDown) return structuredReturn(false, 429, 'Too many requests')

        return structuredReturn(true, 200, 'Email can be sent')
    } catch (err) {
        logger.error('util/mailer', 'Failed to check email sending status', err)
        return structuredReturn(false, 500, 'Failed to check email sending status')
    }
}

const OTPActions = {
    registration: '注册新账户',
    password_reset: '重置密码',
    email_change: '更改邮箱地址',
    two_factor_setup: '设置双因素认证',
    two_factor_disable: '禁用双因素认证',
    sensitive_operation: '执行敏感操作'
}

export const sendOTPEmail = async (
    to: string,
    action: keyof typeof OTPActions,
    expireMinute: number,
    OTPLength: number = 4
) => {
    logger.debug('util/mailer', 'Sending OTP email', { to, action, expireMinute, OTPLength })
    try {
        const sendCheck = await isEmailCanSend(to)
        if (!sendCheck.status) return structuredReturn(false, sendCheck.code, sendCheck.message)

        const { status: otpStatus, data: OTP } = await generateHex(OTPLength)
        if (!otpStatus || !OTP) return structuredReturn(false, 500, 'Failed to generate OTP')

        const cacheResult = await cache.insertCache(`mail:otp:${action}:${to.toLowerCase()}`, OTP, expireMinute * 60)
        if (!cacheResult) return structuredReturn(false, 500, 'Failed to cache OTP')

        const sendResult = await sendEmail(
            to,
            '【MIAOMC】验证你的操作',
            emailTemplates.verificationEmail({ action: OTPActions[action], OTP, expireMinute })
        )
        if (!sendResult.status)
            return structuredReturn(false, sendResult.code || 500, sendResult.message || 'Internal error')

        return structuredReturn(true, 200, 'OTP email sent successfully')
    } catch (err) {
        logger.error('util/mailer', 'Failed to send OTP email', err)
        return structuredReturn(false, 500, 'Failed to send OTP email')
    }
}

export const verifyOTP = async (to: string, action: keyof typeof OTPActions, OTP: string) => {
    logger.debug('util/mailer', 'Verifying OTP email', { to, action })
    try {
        const cachedOTP = await cache.readCache<string>(`mail:otp:${action}:${to.toLowerCase()}`)
        if (!cachedOTP) return structuredReturn(false, 400, 'OTP is invalid or has expired, please request a new one')

        if (cachedOTP !== OTP) {
            const cacheAttemptsKey = `mail:otp_attempts:${action}:${to.toLowerCase()}`
            const current = await cache.readCache<number>(cacheAttemptsKey)
            if (!current) {
                await cache.insertCache(cacheAttemptsKey, 1, 15 * 60)
            } else {
                const attempts = current + 1
                await cache.updateCache(cacheAttemptsKey, attempts, 15 * 60)
                if (attempts >= 6) {
                    await cache.removeCache(`mail:otp:${action}:${to.toLowerCase()}`)
                    await cache.removeCache(cacheAttemptsKey)
                    return structuredReturn(false, 400, 'OTP is invalid or has expired, please request a new one')
                }
            }
            return structuredReturn(false, 400, 'OTP is incorrect')
        }

        cache.removeCache(`mail:otp:${action}:${to.toLowerCase()}`)
        cache.removeCache(`mail:otp_attempts:${action}:${to.toLowerCase()}`)

        return structuredReturn(true, 200, 'OTP verified successfully')
    } catch (err) {
        logger.error('util/mailer', 'Failed to verify OTP email', err)
        return structuredReturn(false, 500, 'Failed to verify OTP email')
    }
}

const NotificationActions = {
    player_bind: '账户绑定',
    password_changed: '密码更改',
    email_changed: '邮箱更改',
    new_login: '新设备登录',
    suspicious_activity: '异常活动'
}
export const sendNotificationEmail = async (
    to: string,
    action: keyof typeof NotificationActions,
    ...args: unknown[]
) => {
    logger.debug('util/mailer', 'Sending notification email', { to, action, args })
    try {
        const sendResult = await sendEmail(
            to,
            `【MIAOMC】${NotificationActions[action]}通知`,
            emailTemplates.notificationEmail({
                title: NotificationActions[action],
                message: `我们检测到您的账户有以下操作：${NotificationActions[action]}，如果是您本人操作，请忽略此邮件；如果不是您本人操作，请立即联系MIAOMC Support。`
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
