/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable unused-imports/no-unused-vars */
import { logger } from '@util/logger.util'
import crypto, { randomInt } from 'crypto'
import z from 'zod'

// 仅允许 http(s) 协议（支持 localhost 开发回调），拒绝 javascript: / data: 等可被用于 XSS 的 scheme
const URL_TYPE = z.url({ protocol: /^https?$/ })

/**
 * 验证并尝试解析一个字符串是否为合法的 JSON
 *
 * @param str 待验证的字符串
 * @returns { status: boolean, data?: T } status 表示是否成功解析，data 在成功时包含解析后的数据
 */
export const isJSON = <T>(str: string): { status: boolean; data?: T } => {
    try {
        const data = JSON.parse(str)
        return { status: true, data }
    } catch (err) {
        return { status: false }
    }
}

/**
 * 将传入的值安全地转换为指定的目标类型
 *
 * @param targetType 目标类型，支持 'string' | 'number' | 'boolean' | 'object'
 * @param value 待转换的值
 * @returns { status: boolean, data?: T } status 表示是否成功转换，data 在成功时包含转换后的数据
 */
export const parseTo = <T>(targetType: 'string' | 'number' | 'boolean' | 'object', value: T) => {
    try {
        let data: string | number | boolean | object
        switch (targetType) {
            case 'string':
                data = String(value)
                break
            case 'number':
                data = Number(value)
                // 【建议加这行】防止转换出 NaN 导致后面计算出错
                if (isNaN(data as number)) return { status: false }
                break
            case 'boolean':
                // 【建议加这行】防止字符串 "false" 被转成 true
                data = String(value) === 'false' ? false : Boolean(value)
                break
            case 'object':
                data = typeof value === 'string' ? JSON.parse(value) : value
                break
            default:
                return { status: false }
        }
        return { status: true, data }
    } catch (err) {
        return { status: false }
    }
}

/**
 * 验证传入的字符串是否可以被正确进行 Base64 解码
 *
 * @param str 待验证的 Base64 字符串
 * @returns { status: boolean, data?: string } 如果成功则返回验证后的 UTF-8 字符串
 */
export const isBase64 = (str: string): { status: boolean; data?: string } => {
    try {
        const data = Buffer.from(str, 'base64').toString('utf-8')
        return { status: true, data }
    } catch (e) {
        return { status: false }
    }
}

/**
 * 验证传入的字符串是否是格式正确的电子邮件地址
 *
 * @param str 待验证的字符串
 * @returns { status: boolean } 如果是合法邮箱则返回 true
 */
export const isEmail = (str: string): { status: boolean } => {
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/
    return { status: emailRegex.test(str) }
}

/**
 * 验证传入的字符串是否是 10 位纯数字电话号码
 *
 * @param str 待验证的字符串
 * @returns { status: boolean } 如果是 10 位数字则返回 true
 */
export const isPhoneNumber = (str: string): { status: boolean } => {
    const phoneRegex = /^[0-9]{10}$/
    return { status: phoneRegex.test(str) }
}

/**
 * 构建系统内部使用的标准化返回结构（常用于 Service 或 Processor 层）
 *
 * @param status 执行状态（成功或失败）
 * @param code 业务状态码
 * @param message 结果说明信息
 * @param data 可选的携带数据
 * @returns 标准化的数据返回对象
 */
export const structuredReturn = <T = null>(status: boolean, code: number, message: string, data: T | null = null) => {
    // 只有在非测试环境，或者显式开启了 DEBUG 模式时，才输出此日志，避免测试时刷屏
    if (code >= 300 && (process.env.NODE_ENV !== 'test' || process.env.APP_DEBUG === 'true')) {
        logger.debug(
            'Global',
            `Returning structured response with non-success status: ${status}, code: ${code}, message: ${message}`
        )
    }
    return { status, code, message, data }
}

/**
 * 生成指定长度的随机 Hex（十六进制）字符串（常用于生成 Token、Salt 或密钥）
 *
 * @param length 想要生成的字节长度（注意：最终返回的十六进制字符串长度为 length * 2）。默认为 32
 * @returns { status: boolean, data?: string } 成功时返回包含 hex 字符串的对象
 */
// 此处得 async 是没有必要的 TODO: 将此函数改为同步函数，直接返回字符串或抛出错误即可，调用方根据需要进行 try-catch 处理
export const generateHex = (length: number = 32) => {
    try {
        if (!Number.isInteger(length) || length <= 0) return { status: false }
        const token = crypto
            .randomBytes(Math.ceil(length / 2))
            .toString('hex')
            .slice(0, length)
        return { status: true, data: token }
    } catch (error) {
        return { status: false }
    }
}

type CurrentTimestampFn = {
    (type: 'seconds' | 'milliseconds', format: 'ISOString'): string
    (type?: 'seconds' | 'milliseconds', format?: 'number'): number
}

/**
 * @function currentTimestamp 获取当前时间戳，默认单位为秒，默认格式为数字
 * @param type 时间戳单位，'seconds' 或 'milliseconds'，默认为 'seconds'
 * @param format 输出格式，'number' 或 'ISOString'，默认为 'number'
 * @returns 当前时间戳，格式根据参数决定
 */
export const currentTimestamp: CurrentTimestampFn = (
    type: 'seconds' | 'milliseconds' = 'seconds',
    format: 'number' | 'ISOString' = 'number'
): any => {
    const now = Date.now()
    const value = type === 'seconds' ? Math.floor(now / 1000) : now

    if (format === 'ISOString') {
        const date = new Date(type === 'seconds' ? value * 1000 : value)
        return date.toISOString()
    }
    return value
}

/**
 * 构建系统对外的 HTTP API 标准化响应结构（常用于 Controller 层）
 *
 * @param status 请求是否成功执行
 * @param code HTTP 状态码
 * @param msg 返回给客户端的消息说明或错误提示
 * @param data 返回给客户端的核心数据载荷
 * @returns 格式化后的 API 响应体
 */
type HTTPStatusCode =
    | 200
    | 201
    | 204
    | 300
    | 301
    | 302
    | 304
    | 400
    | 401
    | 403
    | 404
    | 409
    | 410
    | 429
    | 449
    | 500
    | 502
    | 503

export const structuredResponse = <T>(
    status: boolean,
    code: HTTPStatusCode | number,
    msg: string,
    data: T | null = null
) => {
    const ToSnakeCase = objectToSnakeCase(data)
    return { status, code, message: msg, data: ToSnakeCase }
}

/**
 * 将 32 位的紧凑型 UUID 字符串格式化为标准的连字符格式 (8-4-4-4-12)
 * 通常用于处理 Minecraft 发送或数据库存储的无横杠 UUID 格式
 *
 * @param hex 32位的十六进制 UUID 字符串
 * @returns 带连字符的标准 UUID 字符串
 */
export const formatPlayerUUID = (hex: string): string => {
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

/**
 * 阻塞当前异步流程指定的毫秒数（本质是基于 Promise 的 setTimeout 封装）
 *
 * @param ms 等待的毫秒数
 * @returns Promise
 */
export const waitMS = (ms: number) => {
    return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 模拟一个 50ms 到 150ms 之间的随机延迟
 *
 * 主要用于安全相关的验证场景（如密码校验失败），防止攻击者通过时间旁路（Timing Attack）来探测信息
 *
 * @returns Promise
 */
export const randomDelay = () => new Promise((resolve) => setTimeout(resolve, randomInt(50, 150))) // 模拟随机延迟，防止暴力破解时的时间差攻击
/**
 * 运行时：驼峰 → 下划线
 * sendOTP     → send_otp
 * XMLParser   → xml_parser
 * apiURL      → api_url
 * playerProfile → player_profile
 */
export const toSnakeCaseString = (str: string): string =>
    str
        .replace(/([a-z\d])([A-Z])|([A-Z]+)([A-Z][a-z])/g, (_, a, b, c, d) => (a ? `${a}_${b}` : `${c}_${d}`))
        .toLowerCase()

// ─── 类型层工具 ────────────────────────────────────────────────

type IsUpper<C extends string> = C extends Uppercase<C> ? (C extends Lowercase<C> ? false : true) : false

type IsLower<C extends string> = C extends Lowercase<C> ? (C extends Uppercase<C> ? false : true) : false

/**
 * 类型层：驼峰 → 下划线（与运行时逻辑对齐）
 * 遇到大写字母时往前看一个字符：
 *   - 下一个是小写 → 新词开头，加 _
 *   - 下一个也是大写（连续缩写块）→ 不加 _
 */
export type CamelToSnake<
    S extends string,
    Acc extends string = '',
    PrevUpper extends boolean = false
> = S extends `${infer C}${infer Rest}`
    ? IsUpper<C> extends true
        ? Rest extends `${infer Next}${string}`
            ? IsLower<Next> extends true
                ? // 下一个是小写：新词开头，加 _
                  CamelToSnake<Rest, Acc extends '' ? Lowercase<C> : `${Acc}_${Lowercase<C>}`, false>
                : // 下一个也是大写：连续缩写块
                  // 但如果前一个是小写（PrevUpper=false 且 Acc 非空），也要加 _
                  PrevUpper extends false
                  ? CamelToSnake<Rest, Acc extends '' ? Lowercase<C> : `${Acc}_${Lowercase<C>}`, true>
                  : CamelToSnake<Rest, `${Acc}${Lowercase<C>}`, true>
            : PrevUpper extends false
              ? `${Acc extends '' ? '' : `${Acc}_`}${Lowercase<C>}`
              : `${Acc}${Lowercase<C>}`
        : CamelToSnake<Rest, `${Acc}${C}`, false>
    : Acc

type StripLeadingUnderscore<S extends string> = S extends `_${infer R}` ? R : S

export type Simplify<T> = { [K in keyof T]: T[K] } & {}

export type SnakeCaseProps<T> = T extends Date | RegExp | Uint8Array | string | number | boolean | null | undefined
    ? T
    : T extends Array<infer U>
      ? Simplify<SnakeCaseProps<U>>[]
      : T extends object
        ? Simplify<{
              [K in keyof T as K extends string ? StripLeadingUnderscore<CamelToSnake<K>> : K]: SnakeCaseProps<T[K]>
          }>
        : T

export const objectToSnakeCase = <T>(obj: T): SnakeCaseProps<T> => {
    if (obj === null || typeof obj !== 'object') return obj as unknown as SnakeCaseProps<T>
    if (obj instanceof Date) return obj as unknown as SnakeCaseProps<T>
    if (Array.isArray(obj)) return obj.map(objectToSnakeCase) as unknown as SnakeCaseProps<T>

    return Object.fromEntries(
        Object.entries(obj as object).map(([k, v]) => [toSnakeCaseString(k), objectToSnakeCase(v)])
    ) as SnakeCaseProps<T>
}
/**
 * 递归剔除对象（含嵌套对象与数组）中指定的键名。
 * 只按键名匹配，不按路径匹配。
 * 使用 as const 来获得精确的返回类型推断。
 *
 * @example
 * const excluded = ['password', 'createdAt'] as const
 * const result = omitDeepKeys(userData, excluded)
 */
export function omitDeepKeys<T, K extends readonly PropertyKey[]>(
    value: T,
    keysToOmit: K,
    seen = new WeakSet<object>() // 新增参数，外部调用不需要传
): T extends Record<string, any> ? Omit<T, Extract<K[number], keyof T>> : T {
    // 基础类型 / null 直接返回
    if (value === null || typeof value !== 'object') return value as any
    // 特殊内置对象不处理
    if (value instanceof Date || value instanceof RegExp || value instanceof Uint8Array) return value as any

    // 循环引用检测
    if (seen.has(value as object)) {
        return value as any // 或返回 null，但保留原始引用更安全
    }
    seen.add(value as object)

    if (Array.isArray(value)) {
        return value.map((item) => omitDeepKeys(item, keysToOmit, seen)) as any
    }

    const shouldOmit = new Set(keysToOmit)
    const output: Record<string, unknown> = {}

    for (const [key, nestedValue] of Object.entries(value as Record<string, unknown>)) {
        if (shouldOmit.has(key)) continue
        output[key] = omitDeepKeys(nestedValue, keysToOmit, seen)
    }

    return output as any
}

export const convertToNumber = (value: any): number | null => {
    const num = Number(value)
    return isNaN(num) ? null : num
}

export const isURL = (str: string): { status: boolean; isSecure: boolean } => {
    const result = URL_TYPE.safeParse(str)

    if (!result.success) {
        return { status: false, isSecure: false }
    }

    return {
        status: true,
        isSecure: result.data.startsWith('https://')
    }
}

export const normalizeCallbackUrls = (urls: string[]): { status: boolean; data: string[] } => {
    const normalizedUrls: string[] = []
    for (const url of urls) {
        const trimmedUrl = url.trim()
        if (!isURL(trimmedUrl).status) return { status: false, data: [] }

        try {
            const parsed = new URL(trimmedUrl)
            let pathname = parsed.pathname
            if (pathname.endsWith('/') && pathname !== '/') pathname = pathname.slice(0, -1)
            const normalized = `${parsed.protocol}//${parsed.host}${pathname}${parsed.search}${parsed.hash}`
            normalizedUrls.push(normalized)
        } catch {
            return { status: false, data: [] }
        }
    }
    return { status: true, data: normalizedUrls }
}

export const normalizeSingleUrl = (url: string): { status: boolean; data: string } => {
    const result = normalizeCallbackUrls([url])
    return { status: result.status, data: result.data[0] ?? '' }
}
