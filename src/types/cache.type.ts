import { CacheKeyBuilder, defineCacheKey } from '@util/cacheKey.util'

/*
 * Cache Key 定义
 *
 * 命名约定：资源 → 操作 → 产物
 *   语义路径：CacheKey.user.register.lock
 *   Redis 模板：user:email:{email}:register:lock
 *
 * 为什么这样排：
 *   - 前半段是「定位」（哪个实体 + 哪个标识），后半段是「动作」，排查时一眼看出这条 key 在做什么
 *   - 语义路径与调用链一致（processUserRegister 拿 register 锁）
 *   - 全部使用祈使动词（register / create / update / delete / transfer / rotate / verify / redeem / syncGroup），
 *     不再出现现有代码 creating / registering / syncGroup 混用的问题
 *
 * 模板是唯一的事实来源：参数类型由 defineKey 从占位符自动推导，没有第二份声明可以漂移。
 * 变量段会被编码成 base64url（字母表 A-Z a-z 0-9 - _）：
 *   - 变量段永远不可能包含分隔符 ':'，key 结构不会被参数撑破，多占位符也不会产生歧义
 *   - 顺带消除「用恶意参数伪造另一个逻辑 key」的 key 注入
 *   - 代价：膨胀 1.33x、不可读，用 explainCacheKey 反查
 *
 * 使用约定：
 *   - CacheKey 树只作「定义源」，业务代码不要直接引用
 *   - 生成 key 一律用 buildCacheKey('action', params)
 *   - 只有测试 / 工具需要反查模板时才引用 CacheKey
 *
 * 新增一条 key 只需要在这里加一行 defineCacheKey(...)。
 */

/** 允许出现在 key 变量段中的原始值类型。对象/数组不允许（JSON.stringify 键序不稳定，会生成不同 key） */
export type CacheParamValue = string | number | boolean

/**
 * key 的用途。决定这条 key 能交给哪些 API：
 *   value   — insertCache / readCache / updateCache
 *   lock    — lock / unlock
 *   counter — increment（不走序列化，禁止与 value 混用）
 *   set     — setAdd / setMembers
 *   zset    — sortedSet*
 */
export type CacheKind = 'value' | 'lock' | 'counter' | 'set' | 'zset'

/**
 * 由 defineKey 产出的 Redis Key。
 * 裸 string 不能直接传入 cache.repo / lockOperation；__kind 是纯类型层的幽灵字段，
 * 运行时不存在，但能把 lock key 和普通缓存 key 在编译期区分开。
 */
export type CacheRedisKey<K extends CacheKind = CacheKind> = string & {
    readonly __brand: 'CacheKey'
    readonly __kind?: K
}

/**
 * 从模板后缀推导 key 的用途。命名约定把「产物」放在最后一段，所以
 *   'challenge:pow:{ticket}:verify:lock' → 'lock'
 *   'app:id:{appId}:secret'              → 'value'
 * 后续接入 set / counter 时在这里加规则即可。
 */
export type CacheKindOfTemplate<S extends string> = S extends `${string}:lock` ? 'lock' : 'value'

/**
 * 从模板字面量类型中提取占位符名。
 * 模板字面量的 infer 是非贪婪的：第一个 infer 匹配到第一个 '{' 之前，第二个匹配到第一个 '}' 之前。
 *   'mail:otp:{action}:{email}' → 'action' | 'email'
 */
export type CacheKeyPlaceholders<S extends string> = S extends `${infer _Head}{${infer P}}${infer Rest}`
    ? P | CacheKeyPlaceholders<Rest>
    : never

/**
 * 全部 Cache Key
 *
 * 命名约定：资源 → 操作 → 产物，产物放在最后一段。
 * 以 ':lock' 结尾的模板自动推断为 lock，其余默认 value；
 * set / counter / zset 需要显式传第二个参数（见 defineCacheKey）。
 */
export const CacheKey = {
    user: {
        register: { lock: defineCacheKey('user:email:{email}:register:lock') },
        create: { lock: defineCacheKey('user:email:{email}:create:lock') },
        update: { lock: defineCacheKey('user:id:{userId}:update:lock') },
        delete: { lock: defineCacheKey('user:id:{userId}:delete:lock') },
        suspend: { lock: defineCacheKey('user:id:{userId}:suspend:lock') },

        playerName: {
            // 同步过程的互斥锁（短 TTL，成功后立刻释放）
            sync: { lock: defineCacheKey('user:id:{userId}:playerName:sync:lock') },
            // 手动同步的 24h 幂等锁（长 TTL，成功时保留到自然过期，失败时补偿释放）
            syncCooldown: { lock: defineCacheKey('user:id:{userId}:playerName:syncCooldown:lock') },
            // 自动同步的 7d 幂等锁
            autoSyncCooldown: { lock: defineCacheKey('user:id:{userId}:playerName:autoSyncCooldown:lock') }
        },

        profile: {
            transferPrimary: { lock: defineCacheKey('user:id:{userId}:profile:transferPrimary:lock') }
        },

        /** 用户所有 session token 的集合 */
        sessions: defineCacheKey('user:id:{userId}:sessions', 'set'),
        /** 用户所有 introspect token 的集合 */
        introspects: defineCacheKey('user:id:{userId}:introspects', 'set')
    },

    profile: {
        create: { lock: defineCacheKey('profile:player:{playerUUID}:create:lock') },
        update: { lock: defineCacheKey('profile:id:{profileId}:update:lock') }
    },

    player: {
        create: { lock: defineCacheKey('player:uuid:{playerUUID}:create:lock') },
        syncGroup: { lock: defineCacheKey('player:uuid:{playerUUID}:syncGroup:lock') },
        /** 玩家权限组缓存 */
        group: defineCacheKey('player:uuid:{playerUUID}:group')
    },

    app: {
        info: defineCacheKey('app:id:{appId}:info'),
        secret: defineCacheKey('app:id:{appId}:secret'),
        create: { lock: defineCacheKey('app:name:{name}:create:lock') },
        update: { lock: defineCacheKey('app:id:{appId}:update:lock') },
        delete: { lock: defineCacheKey('app:id:{appId}:delete:lock') },
        transfer: { lock: defineCacheKey('app:id:{appId}:transfer:lock') },
        /** 签名 nonce 防重放（SET NX + TTL） */
        signatureNonce: { lock: defineCacheKey('app:id:{appId}:signature:{appNonce}:{signature}:lock') },
        oauth: {
            ticket: {
                redeem: { lock: defineCacheKey('app:id:{appId}:ticket:{ticket}:redeem:lock') },
                authorize: { lock: defineCacheKey('ticket:{ticket}:authorize:lock') }
            },
            revokedAllAt: defineCacheKey('app:id:{appId}:oauth:revokedAt'),
            pairwise: {
                create: { lock: defineCacheKey('app:id:{appId}:{subjectType}:id:{subjectId}:pairwise:create:lock') }
            },
            introspect: {
                create: { lock: defineCacheKey('app:id:{appId}:{subjectType}:id:{subjectId}:introspect:create:lock') }
            }
        },
        /** 相关Subject是否已授权相关App */
        subjectAuthorized: defineCacheKey('app:id:{appId}:{subjectType}:id:{subjectId}:authorized')
    },

    pairwise: {
        identifier: defineCacheKey('pairwise:{subjectType}:{subjectId}:app:{appId}')
    },

    challenge: {
        pow: defineCacheKey('challenge:pow:{ticket}'),
        pass: defineCacheKey('challenge:pass:{passKey}'),
        verify: { lock: defineCacheKey('challenge:pow:{ticket}:verify:lock') }
    },

    ticket: {
        data: defineCacheKey('ticket:{ticket}:data')
    },

    bind: {
        token: defineCacheKey('bind:token:{token}')
    },

    mail: {
        cooldown: defineCacheKey('mail:email:{email}:cooldown'),
        otp: defineCacheKey('mail:email:{email}:otp:{action}'),
        otpAttempts: defineCacheKey('mail:email:{email}:otpAttempts:{action}')
    },

    session: {
        // 创建 session 时按 user 加锁
        create: { lock: defineCacheKey('user:id:{userId}:session:create:lock') },
        edit: { lock: defineCacheKey('session:token:{token}:edit:lock') },
        rotate: { lock: defineCacheKey('session:token:{token}:rotate:lock') },
        data: defineCacheKey('session:token:{token}:data')
    },

    introspect: {
        update: { lock: defineCacheKey('introspect:token:{token}:update:lock') },
        rotate: { lock: defineCacheKey('introspect:token:{token}:rotate:lock') },
        data: defineCacheKey('introspect:token:{token}:data')
    },

    site: {
        option: defineCacheKey('site:option:{optionKey}'),
        publicConfigs: defineCacheKey('site:public:configs')
    },

    admin: {
        overview: defineCacheKey('admin:overview:stats')
    },

    rateLimit: {
        action: defineCacheKey('passport:rateLimit:ip:{ip}:action:{action}:window:{timeWindow}', 'counter')
    },

    /**
     * PassportGuard 相关缓存 Key
     * 注意：{ip} 参数传入规范化后的单 IP 或 IPv6 全球单播归并后的 /64 网段 subject
     */
    guard: {
        action: defineCacheKey('passport:guard:ip:{ip}:action:{action}', 'counter'),
        dimension: defineCacheKey('passport:guard:ip:{ip}:dim:{dimension}', 'counter'),
        ban: defineCacheKey('passport:guard:ip:{ip}:ban'),
        challenge: defineCacheKey('passport:guard:ip:{ip}:challenge'),
        /** 挑战安全审计写入节流（按 IP subject + 事件类型时间窗去重，防流量放大写库） */
        challengeAuditThrottle: defineCacheKey('passport:guard:ip:{ip}:challengeAudit:{event}'),
        history: defineCacheKey('passport:guard:ip:{ip}:history', 'zset')
    }
}

// ---------------------------------------------------------------------------
// 从 CacheKey 树反推类型
// ---------------------------------------------------------------------------

type IsKeyBuilder<T> = T extends (...args: never[]) => unknown ? true : false

type Leaves<T, Prefix extends string = ''> = {
    [K in keyof T]: IsKeyBuilder<T[K]> extends true ? `${Prefix}${K & string}` : Leaves<T[K], `${Prefix}${K & string}.`>
}[keyof T]

type NodeOf<T, Path extends string> = Path extends `${infer Head}.${infer Tail}`
    ? Head extends keyof T
        ? NodeOf<T[Head], Tail>
        : never
    : Path extends keyof T
      ? T[Path]
      : never

/** 所有合法 action，例如 'user.register.lock' | 'app.ticket.redeem.lock' | ... */
export type CacheAction = Leaves<typeof CacheKey>

/** 某个 action 对应的生成器类型 */
export type CacheKeys<A extends CacheAction> = NodeOf<typeof CacheKey, A>

/** 某个 action 需要的参数类型，例如 CacheParams<'user.register.lock'> = Record<'email', CacheParamValue> */
export type CacheParams<A extends CacheAction> = CacheKeys<A> extends (params: infer P) => CacheRedisKey ? P : never

// ---------------------------------------------------------------------------
// 按 kind 过滤的 action 联合
// ---------------------------------------------------------------------------

type LeavesOfKind<T, K extends CacheKind, Prefix extends string = ''> = {
    [P in keyof T]: IsKeyBuilder<T[P]> extends true
        ? T[P] extends (...args: never[]) => CacheRedisKey<K>
            ? `${Prefix}${P & string}`
            : never
        : LeavesOfKind<T[P], K, `${Prefix}${P & string}.`>
}[keyof T]

/** 只看某种 kind 的 action 联合 */
export type CacheActionOfKind<K extends CacheKind> = LeavesOfKind<typeof CacheKey, K>

/** 所有 lock action，例如 'user.register.lock' | 'session.rotate.lock' | ... */
export type CacheLockAction = CacheActionOfKind<'lock'>

/** 所有普通缓存（value）action */
export type CacheValueAction = CacheActionOfKind<'value'>

/** 某个 action 的 kind */
export type CacheKindOf<A extends CacheAction> =
    CacheKeys<A> extends (...args: never[]) => CacheRedisKey<infer K> ? K : never

// ---------------------------------------------------------------------------
// 运行时扁平表：让 buildCacheKey 能按字符串 action 查表
// ---------------------------------------------------------------------------

type AnyCacheKeyBuilder = CacheKeyBuilder<string>

const flattenCacheKeys = (node: Record<string, unknown>, prefix = ''): Record<string, AnyCacheKeyBuilder> => {
    const entries: Record<string, AnyCacheKeyBuilder> = {}

    for (const [key, value] of Object.entries(node)) {
        const path = prefix ? `${prefix}.${key}` : key

        if (typeof value === 'function') {
            entries[path] = value as unknown as AnyCacheKeyBuilder
            continue
        }

        Object.assign(entries, flattenCacheKeys(value as Record<string, unknown>, path))
    }

    return entries
}

/** action → 生成器，模块加载时构建一次（与 CacheKey 树指向同一批函数） */
export const CACHE_KEY_REGISTRY = flattenCacheKeys(CacheKey as unknown as Record<string, unknown>) as unknown as {
    [A in CacheAction]: CacheKeys<A>
}

/**
 * 按 action 字符串生成 key，给「第一个参数需要候选列表」的 API 用。
 *
 *   buildCacheKey('challenge.verify.lock', { ticket })   // CacheRedisKey<'lock'>
 *   buildCacheKey('app.secret', { appId })               // CacheRedisKey<'value'>
 *
 * 与 CacheKey.challenge.verify.lock({ ticket }) 完全等价，只是入口形态不同。
 */
export const buildCacheKey = <A extends CacheAction>(
    action: A,
    params: CacheParams<A>
): CacheRedisKey<CacheKindOf<A>> => {
    const build = CACHE_KEY_REGISTRY[action] as unknown as (
        input: Record<string, CacheParamValue>
    ) => CacheRedisKey<CacheKindOf<A>>

    return build(params as unknown as Record<string, CacheParamValue>)
}
