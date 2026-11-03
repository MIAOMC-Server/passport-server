import type {
    CacheKeyPlaceholders,
    CacheKind,
    CacheKindOfTemplate,
    CacheParamValue,
    CacheRedisKey
} from '@passport-types/cache.type'

const PLACEHOLDER_PATTERN = /\{(\w+)\}/g

/**
 * 按占位符名字做的归一化。
 *
 * 归一化必须发生在编码之前 —— base64url 结果大小写敏感，编码之后无法再纠正。
 * 未登记的占位符只做 trim。
 *
 * 注意：归一化按「占位符名」全局生效，任何叫 email 的参数都会被 trim + 小写。
 * 若将来出现需要保留大小写的 email 参数，必须改名而不能依赖这里的特例。
 */
const PARAM_NORMALIZERS: Record<string, (value: string) => string> = {
    // email 一律按小写参与 key，避免 A@X.com / a@x.com 产生两条不同的 key
    email: (value) => value.trim().toLowerCase()
}

const normalizeParam = (name: string, value: CacheParamValue | undefined): string => {
    if (value === undefined || value === null) throw new Error(`Cache key param "${name}" is required`)

    if (typeof value === 'number') {
        if (!Number.isFinite(value)) throw new Error(`Cache key param "${name}" must be a finite number`)
        return String(value)
    }

    if (typeof value === 'boolean') return value ? 'true' : 'false'

    const normalizer = PARAM_NORMALIZERS[name]
    const normalized = normalizer ? normalizer(value) : value.trim()

    if (normalized.length === 0) throw new Error(`Cache key param "${name}" cannot be empty`)

    return normalized
}

/**
 * base64url 的字母表是 A-Z a-z 0-9 - _，永远不包含 ':'，
 * 因此变量段不会撑破 key 结构，也不可能被用来伪造另一个逻辑 key。
 * 膨胀率 1.33x（字母表固定、无 '=' 填充）。
 */
const encodeParam = (value: string): string => Buffer.from(value, 'utf8').toString('base64url')

const fillTemplate = (template: string, params: Record<string, CacheParamValue | undefined>): string =>
    template.replace(PLACEHOLDER_PATTERN, (_match, name: string) => encodeParam(normalizeParam(name, params[name])))

/**
 * 由 defineCacheKey 产出的 key 生成器。
 * 参数类型由模板占位符推导；返回值带上 kind，
 * 于是 lock key 不能被当成普通缓存 key 用，反之亦然。
 */
export type CacheKeyBuilder<T extends string, K extends CacheKind = CacheKindOfTemplate<T>> = ((
    params: Record<CacheKeyPlaceholders<T>, CacheParamValue>
) => CacheRedisKey<K>) & {
    /** 原始模板，调试 / 反解时用 */
    readonly template: T
    /** 该 key 的用途 */
    readonly kind: K
}

/**
 * 把一个 key 模板变成生成器，参数类型自动从占位符推导。
 *
 *   const key = defineCacheKey('user:email:{email}:register:lock')
 *   key({ email: 'user@example.com' })  // 'user:email:dXNlckBleGFtcGxlLmNvbQ:register:lock'
 *   key({})                             // ✗ 缺少 email
 *   key({ email: 'a', nope: 1 })        // ✗ 多余字段
 *
 * kind 默认由模板后缀推导：':lock' → lock，其余 → value。
 * set / counter / zset 显式传入第二个参数，例如：
 *   defineCacheKey('user:id:{userId}:sessions', 'set')
 *
 * ':lock' 模板只允许声明为 lock —— 传其它 kind 会得到 never，编译期报错。
 */
export const defineCacheKey = <T extends string, K extends CacheKind = CacheKindOfTemplate<T>>(
    template: T,
    kind?: CacheKindOfTemplate<T> extends 'lock' ? 'lock' : K
): CacheKeyBuilder<T, K> => {
    const resolvedKind = (kind ?? (template.endsWith(':lock') ? 'lock' : 'value')) as K

    const build = (params: Record<CacheKeyPlaceholders<T>, CacheParamValue>) =>
        fillTemplate(template, params as Record<string, CacheParamValue>) as CacheRedisKey<K>

    return Object.assign(build, { template, kind: resolvedKind })
}

const isPlaceholderSegment = (segment: string): boolean => /^\{\w+\}$/.test(segment)

/**
 * 反向解析：用模板判断哪一段是变量，只对变量段做 base64url 解码。
 * 不能用正则猜段 —— base64url 的字母表和普通字面量段无法区分（'data' 也是合法 base64url）。
 */
export const decodeCacheKey = (template: string, key: string): string => {
    const templateSegments = template.split(':')
    const keySegments = key.split(':')

    if (templateSegments.length !== keySegments.length) return key

    return templateSegments
        .map((segment, index) =>
            isPlaceholderSegment(segment) ? Buffer.from(keySegments[index], 'base64url').toString('utf8') : segment
        )
        .join(':')
}

/**
 * 调试用：把某个生成器产出的 key 还原成可读形式。
 *
 *   explainCacheKey(CacheKey.user.register.lock, 'user:email:Rm9vQGV4YW1wbGUuY29t:register:lock')
 *   // 'user:email:foo@example.com:register:lock'
 */
export const explainCacheKey = <T extends string>(builder: CacheKeyBuilder<T>, key: CacheRedisKey): string =>
    decodeCacheKey(builder.template, key)
