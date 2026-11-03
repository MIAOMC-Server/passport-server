// 1. 加上 <const T extends number> 让 payload 能够推断出具体数字字面量（如 1、10）
import { buildCacheKey } from '@passport-types/cache.type'
import { cache } from '@repo/cache.repo'
import { ContextService } from '@service/context.service'

const RateLimitRate = <const T extends number>(payload: T) => {
    return { __passportRateLimitRate: true as const, payload }
}

const RatelimitPolicies = {
    request: {
        user: {
            login: {
                limit: {
                    perIpPerSecond: RateLimitRate(1),
                    perIpPerMinute: RateLimitRate(10)
                }
            },
            register: {
                limit: {
                    perIpPerHour: RateLimitRate(5),
                    perIpPerDay: RateLimitRate(20)
                }
            }
        }
    }
}

// 体操：推断出所有的以 `.` 分割的 key 路径 (只允许最终是 RateLimit 对象的路径)
type InferPoliciesPaths<T, Prefix extends string = ''> = {
    [K in keyof T]: T[K] extends { __passportRateLimitRate: true }
        ? `${Prefix}${K & string}`
        : T[K] extends object
          ? InferPoliciesPaths<T[K], `${Prefix}${K & string}.`>
          : never
}[keyof T]

/**
 * @deprecated 该函数从头到尾都未被使用过，且 RateLimit 对象的结构非常简单，全量迁移到 PassportGuardService
 */
export class RateLimiterService {
    /**
     * 评估请求是否触达限制
     * @param action 对应的 RateLimit Action, 比如 'request.user.login.limit.perIpPerSecond'
     * @returns 是否允许请求通过 (未触发RateLimit返回 true, 已触发返回 false)
     */
    static async evaluateRequest<Path extends InferPoliciesPaths<typeof RatelimitPolicies>>(
        action: Path
    ): Promise<boolean> {
        const ip = ContextService.getGlobalContext()?.ipAddress
        if (!ip) return true

        // 1. 获取对应的限制数值
        const parts = action.split('.')
        let current: unknown = RatelimitPolicies
        for (const p of parts) {
            current = (current as Record<string, unknown>)[p]
        }
        const limitValue = (current as { payload: number }).payload

        // 2. 根据后缀推断缓存过期时间（周期）
        let periodSeconds = 60
        const suffix = parts[parts.length - 1]
        switch (suffix) {
            case 'perIpPerSecond':
                periodSeconds = 1
                break
            case 'perIpPerMinute':
                periodSeconds = 60
                break
            case 'perIpPerHour':
                periodSeconds = 3600
                break
            case 'perIpPerDay':
                periodSeconds = 86400
                break
            default:
                periodSeconds = 60
        }

        // 3. 构建 Redis Key（基于固定时间窗口 Fixed Window，确保精准周期隔离）
        // 例如当 period 为 60 秒时，同一分钟内的并发请求都会落到同一个时间窗口内
        const timeWindow = Math.floor(Date.now() / 1000 / periodSeconds)
        const cacheKey = buildCacheKey('rateLimit.action', { ip, action, timeWindow })

        // 4. 使用原子化自增操作 (Redis INCR) 来避免并发请求时的读写竞争 (Race Condition)
        const count = await cache.increment(cacheKey)

        if (count === 1) {
            // 当周期窗口刚刚切换，该 Key 第一次生成时，立刻赋给它过期时间
            // 周期时间增加一定冗余 (比如 * 2)，使其平滑过期而不至于产生 Redis 内存泄漏
            await cache.resetExpire(cacheKey, periodSeconds * 2)
        }

        return count <= limitValue
    }
}

/**
 * @deprecated 该函数从头到尾都未被使用过，且 RateLimit 对象的结构非常简单，全量迁移到 PassportGuardService
 */
export const PassportLimiter = new RateLimiterService()
