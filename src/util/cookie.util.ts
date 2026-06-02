import { CookieSerializeOptions } from '@fastify/cookie'
import { appConfig } from '@util/getConfig.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

export type AllowedCookieName =
    | 'passport-session'
    | 'bind-session'
    | 'miaomc-global-profile'
    | 'passport-challenge-ticket'
    | 'passport-challenge-passkey'

const PERMANENT_MAX_AGE = 10 * 365 * 24 * 3600

const cookieMaxAgeMap: Record<AllowedCookieName | 'Permanent', number> = {
    Permanent: PERMANENT_MAX_AGE, // 10年，近似永久
    'bind-session': 30 * 60, // 30分钟
    'passport-session': 14 * 24 * 3600, // 14天
    'miaomc-global-profile': PERMANENT_MAX_AGE, // 10年，近似永久
    'passport-challenge-ticket': 60, // 60秒
    'passport-challenge-passkey': 15 * 60 // 15分钟
}

export interface SetSecureCookieConfig {
    name: AllowedCookieName
    value: string
    maxAgeSec?: number | 'Permanent'
    options?: CookieSerializeOptions
}

/**
 * 统一下发安全 Cookie 的工具方法
 *
 * @param reply FastifyReply 实例
 * @param config.name Cookie 的名称
 * @param config.value Cookie 的值
 * @param config.maxAgeSec 可选。Cookie 有效期（单位：秒）。优先使用此值，如果不传则自动匹配 cookieMaxAgeMap 的默认值
 * @param config.options 额外覆盖的 CookieSerializeOptions (如 path, sameSite 等)
 */
export const setSecureCookie = (reply: FastifyReply, { name, value, maxAgeSec, options }: SetSecureCookieConfig) => {
    logger.debug('util/cookie', `Setting secure cookie: ${name}`)

    if (!cookieMaxAgeMap[name] && maxAgeSec === undefined) {
        logger.error('util/cookie', `Unknown cookie maxAge: ${name}`)
        return reply
    }

    let finalMaxAge: number
    const mappedMaxAge = maxAgeSec ?? cookieMaxAgeMap[name]
    if (mappedMaxAge === 'Permanent') {
        finalMaxAge = cookieMaxAgeMap['Permanent'] as number
    } else {
        finalMaxAge = mappedMaxAge as number
    }

    const cookieOptions: CookieSerializeOptions = {
        path: '/',
        maxAge: finalMaxAge,
        signed: true,
        secure: appConfig('PRODUCTION', 'boolean', true) as boolean,
        sameSite: 'lax',
        httpOnly: true,
        ...options
    }
    return reply.setCookie(name, value, cookieOptions)
}

/**
 *
 * @param reply FastifyReply 实例
 * @param config.name Cookie 的名称
 * @param config.options 额外覆盖的 CookieSerializeOptions (如 path, sameSite 等)，需与设置 Cookie 时保持一致
 */
export const clearSecureCookie = (
    reply: FastifyReply,
    { name, options }: { name: AllowedCookieName; options?: CookieSerializeOptions }
) => {
    logger.debug('util/cookie', `Clearing secure cookie: ${name}`)
    const cookieOptions: CookieSerializeOptions = {
        path: '/',
        signed: true,
        secure: appConfig('PRODUCTION', 'boolean', true) as boolean,
        sameSite: 'lax',
        ...options
    }
    return reply.clearCookie(name, cookieOptions)
}

/**
 * 统一读取并解签安全的 Cookie 的工具方法
 *
 * @param req FastifyRequest 实例
 * @param name Cookie 的名称
 * @returns 验证通过的 Cookie 值，如果没有或无效则返回 null
 */
export const readSecureCookie = (req: FastifyRequest, name: AllowedCookieName): string | null => {
    logger.debug('util/cookie', `Reading secure cookie: ${name}`)

    const rawCookie = req.cookies[name]
    if (!rawCookie) return null

    const unsigned = req.unsignCookie(rawCookie)
    if (!unsigned.valid || !unsigned.value) return null

    return unsigned.value
}
