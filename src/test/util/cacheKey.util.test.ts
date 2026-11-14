import {
    buildCacheKey,
    CACHE_KEY_REGISTRY,
    CacheKey,
    CacheLockAction,
    CacheParamValue,
    CacheRedisKey
} from '@passport-types/cache.type'
import { decodeCacheKey, defineCacheKey, explainCacheKey } from '@util/cacheKey.util'

type AnyBuilder = ((params: Record<string, CacheParamValue>) => string) & {
    readonly template: string
    readonly kind: string
}

const flattenKeyTree = (node: Record<string, unknown>, prefix = ''): Array<[string, AnyBuilder]> => {
    const entries: Array<[string, AnyBuilder]> = []

    for (const [key, value] of Object.entries(node)) {
        const path = prefix ? `${prefix}.${key}` : key
        if (typeof value === 'function') {
            entries.push([path, value as unknown as AnyBuilder])
            continue
        }
        entries.push(...flattenKeyTree(value as Record<string, unknown>, path))
    }

    return entries
}

const ALL_KEYS = flattenKeyTree(CacheKey as unknown as Record<string, unknown>)

const placeholdersOf = (template: string): string[] => Array.from(template.matchAll(/\{(\w+)\}/g), (match) => match[1])

const sampleParams = (template: string): Record<string, string> =>
    Object.fromEntries(placeholdersOf(template).map((name) => [name, 'sample-value']))

describe('Cache Key', () => {
    it('注册的 key 集合应该保持稳定（新增 key 时此快照会 diff）', () => {
        expect(ALL_KEYS.map(([action]) => action).sort()).toMatchSnapshot('registered cache keys')
    })

    it('应该同时注册 lock 与普通缓存 key', () => {
        const lockEntries = ALL_KEYS.filter(([, builder]) => builder.kind === 'lock')
        const otherEntries = ALL_KEYS.filter(([, builder]) => builder.kind !== 'lock')

        expect(lockEntries.length).toBeGreaterThan(0)
        expect(otherEntries.length).toBeGreaterThan(0)
    })

    it('后缀语义应该与 action 命名和 kind 都一致', () => {
        for (const [action, builder] of ALL_KEYS) {
            expect(builder.template.endsWith(':lock')).toBe(action.endsWith('.lock'))
            expect(builder.kind === 'lock').toBe(builder.template.endsWith(':lock'))
        }
    })

    it('lock key 与普通缓存 key 在类型层可区分', () => {
        const lockKey: CacheRedisKey<'lock'> = CacheKey.challenge.verify.lock({ ticket: 't' })
        const valueKey: CacheRedisKey<'value'> = CacheKey.app.secret({ appId: 'a' })

        // @ts-expect-error 普通缓存 key 不能当锁用
        const wrong: CacheRedisKey<'lock'> = CacheKey.app.secret({ appId: 'a' })

        expect(lockKey.endsWith(':lock')).toBe(true)
        expect(valueKey.endsWith(':secret')).toBe(true)
        expect(wrong).toBe(valueKey)
    })

    it('应该用模板占位符生成 key，且段数与模板一致', () => {
        for (const [action, builder] of ALL_KEYS) {
            const key = builder(sampleParams(builder.template))

            expect(key.split(':')).toHaveLength(builder.template.split(':').length)
            expect(key).toMatch(/^[A-Za-z0-9:._-]+$/)
            expect(action.length).toBeGreaterThan(0)
        }
    })

    it('所有 key 在同一组样本参数下互不冲突', () => {
        const keys = ALL_KEYS.map(([, builder]) => builder(sampleParams(builder.template)))

        expect(new Set(keys).size).toBe(keys.length)
    })

    it('email 参数应该先 trim 再转小写', () => {
        const key = CacheKey.user.register.lock({ email: '  Foo@Example.COM ' })

        expect(key).toBe(`user:email:${Buffer.from('foo@example.com', 'utf8').toString('base64url')}:register:lock`)
    })

    it('变量段包含分隔符时不应撑破 key 结构', () => {
        const key = CacheKey.app.oauth.ticket.redeem.lock({ appId: 'a:b', ticket: 'c:d:e' })

        expect(key.split(':')).toHaveLength(7)
        expect(key.startsWith('app:id:')).toBe(true)
        expect(key.endsWith(':redeem:lock')).toBe(true)
    })

    it('空参数应该抛错', () => {
        expect(() => CacheKey.user.register.lock({ email: '   ' })).toThrow(/cannot be empty/)
    })

    it('decodeCacheKey 应该能还原原始参数', () => {
        for (const [, builder] of ALL_KEYS) {
            const params = sampleParams(builder.template)
            const key = builder(params)
            const expected = builder.template.replace(/\{(\w+)\}/g, (_match, name: string) => params[name])

            expect(decodeCacheKey(builder.template, key)).toBe(expected)
        }
    })

    it('explainCacheKey 应该能还原成可读形式', () => {
        const key = CacheKey.user.register.lock({ email: 'foo@example.com' })

        expect(explainCacheKey(CacheKey.user.register.lock, key)).toBe('user:email:foo@example.com:register:lock')
    })

    it('defineCacheKey 应该支持临时模板', () => {
        const ticketKey = defineCacheKey('ticket:{ticket}:data')

        expect(ticketKey({ ticket: 'abc' })).toBe(`ticket:${Buffer.from('abc').toString('base64url')}:data`)
        expect(ticketKey.template).toBe('ticket:{ticket}:data')
    })

    it('buildCacheKey 应该与树上生成器产出完全一致', () => {
        const viaAction = buildCacheKey('user.register.lock', { email: 'user@example.com' })
        const viaTree = CacheKey.user.register.lock({ email: 'user@example.com' })

        expect(viaAction).toBe(viaTree)
    })

    it('registry 应该覆盖全部 action，且指向同一批生成器', () => {
        expect(Object.keys(CACHE_KEY_REGISTRY).sort()).toEqual(ALL_KEYS.map(([action]) => action).sort())
        expect(CACHE_KEY_REGISTRY['app.secret']).toBe(CacheKey.app.secret)
    })

    it(':lock 模板不允许声明为其它 kind', () => {
        // @ts-expect-error :lock 模板只能声明为 lock
        expect(() => defineCacheKey('user:id:{userId}:thing:lock', 'value')).toBeDefined()

        const setKey = defineCacheKey('user:id:{userId}:things', 'set')
        expect(setKey.kind).toBe('set')
    })

    it('lock action 联合应该排除 value action', () => {
        // @ts-expect-error 'app.secret' 是 value，不属于 lock action
        const notLock: CacheLockAction = 'app.secret'
        const lockAction: CacheLockAction = 'user.register.lock'

        expect(lockAction).toBe('user.register.lock')
        expect(notLock).toBe('app.secret')
    })
})
