import { buildCacheKey } from '@passport-types/cache.type'
import { cache } from '@repo/cache.repo'
import { ContextService } from '@service/context.service'
import { ipSubject } from '@util/ip.util'
import { logger } from '@util/logger.util'

export const riskyLevel = {
    NONE: 0,
    LOW: 1,
    MEDIUM: 2,
    HIGH: 3,
    CRITICAL: 4
} as const

export type RiskyLevel = (typeof riskyLevel)[keyof typeof riskyLevel]

const WINDOW_TTL = 7200 // 120 minutes
const CHALLENGE_TTL = 1800 // 30 minutes
const HISTORY_TTL = 604800 // 7 days
const HISTORY_WINDOW = 518400 // 144 hours

const banDurations: Partial<Record<RiskyLevel, number>> = {
    [riskyLevel.HIGH]: 1800,
    [riskyLevel.CRITICAL]: 5400
}

const actionPolicies = {
    session: {
        rotate: {
            6: riskyLevel.MEDIUM,
            12: riskyLevel.HIGH,
            24: riskyLevel.CRITICAL
        },
        elevation: {
            attempt: {
                16: riskyLevel.LOW,
                24: riskyLevel.MEDIUM,
                32: riskyLevel.HIGH,
                48: riskyLevel.CRITICAL
            },
            failed: {
                6: riskyLevel.LOW,
                12: riskyLevel.MEDIUM,
                24: riskyLevel.HIGH,
                32: riskyLevel.CRITICAL
            }
        },
        verify: {
            failed: {
                signed: {
                    // 伪造签名，攻击行为
                    failed: {
                        3: riskyLevel.MEDIUM,
                        6: riskyLevel.HIGH,
                        12: riskyLevel.CRITICAL
                    }
                },
                unsigned: {
                    failed: {
                        6: riskyLevel.LOW,
                        12: riskyLevel.MEDIUM,
                        24: riskyLevel.HIGH,
                        32: riskyLevel.CRITICAL
                    }
                }
            }
        },
        generate: {
            attempt: {
                24: riskyLevel.LOW,
                48: riskyLevel.MEDIUM,
                96: riskyLevel.HIGH,
                128: riskyLevel.CRITICAL
            },
            failed: {
                12: riskyLevel.LOW,
                24: riskyLevel.MEDIUM,
                48: riskyLevel.HIGH,
                64: riskyLevel.CRITICAL
            }
        }
    },
    user: {
        challenge: {
            attempt: {
                24: riskyLevel.HIGH,
                32: riskyLevel.CRITICAL
            },
            wrongAnswer: {
                6: riskyLevel.HIGH,
                24: riskyLevel.CRITICAL
            },
            unmatchedPassKeyIp: {
                16: riskyLevel.MEDIUM,
                24: riskyLevel.HIGH,
                32: riskyLevel.CRITICAL
            }
        },
        login: {
            attempt: {
                32: riskyLevel.LOW,
                48: riskyLevel.MEDIUM,
                64: riskyLevel.HIGH,
                96: riskyLevel.CRITICAL
            },
            success: {
                32: riskyLevel.LOW,
                48: riskyLevel.MEDIUM,
                64: riskyLevel.HIGH,
                96: riskyLevel.CRITICAL
            },
            failed: {
                12: riskyLevel.LOW,
                24: riskyLevel.MEDIUM,
                48: riskyLevel.HIGH,
                64: riskyLevel.CRITICAL
            }
        },
        register: {
            attempt: {
                8: riskyLevel.LOW,
                12: riskyLevel.MEDIUM,
                16: riskyLevel.HIGH,
                24: riskyLevel.CRITICAL
            }
        },
        sendOTP: {
            6: riskyLevel.LOW,
            8: riskyLevel.MEDIUM,
            16: riskyLevel.HIGH,
            24: riskyLevel.CRITICAL
        },
        profile: {
            oauth: {
                // 越权选择Profile，攻击行为
                selectThatNotBelongToUser: {
                    1: riskyLevel.LOW,
                    3: riskyLevel.MEDIUM,
                    6: riskyLevel.HIGH,
                    12: riskyLevel.CRITICAL
                },
                // 越权选择Profile，攻击行为
                authThatNotBelongToUser: {
                    1: riskyLevel.LOW,
                    3: riskyLevel.MEDIUM,
                    6: riskyLevel.HIGH,
                    12: riskyLevel.CRITICAL
                },
                // 越权选择Profile，攻击行为
                readThatNotBelongToUser: {
                    1: riskyLevel.LOW,
                    3: riskyLevel.MEDIUM,
                    6: riskyLevel.HIGH,
                    12: riskyLevel.CRITICAL
                },
                // 越权撤销Profile授权，攻击行为
                revokeAuthThatNotBelongToUser: {
                    1: riskyLevel.LOW,
                    3: riskyLevel.MEDIUM,
                    6: riskyLevel.HIGH,
                    12: riskyLevel.CRITICAL
                }
            }
        },
        oauth: {
            authAppWithOtherUser: {
                1: riskyLevel.LOW,
                3: riskyLevel.MEDIUM,
                6: riskyLevel.HIGH,
                12: riskyLevel.CRITICAL
            },
            revokeOtherUserAuth: {
                1: riskyLevel.LOW,
                3: riskyLevel.MEDIUM,
                6: riskyLevel.HIGH,
                12: riskyLevel.CRITICAL
            }
        },

        findPasswd: {
            attempt: {
                8: riskyLevel.LOW,
                16: riskyLevel.MEDIUM,
                28: riskyLevel.HIGH,
                32: riskyLevel.CRITICAL
            }
        }
    },
    app: {
        request: {
            unauthorized: {
                32: riskyLevel.LOW,
                48: riskyLevel.MEDIUM,
                64: riskyLevel.HIGH,
                72: riskyLevel.CRITICAL
            }
        },
        exchange: {
            failed: {
                32: riskyLevel.LOW,
                48: riskyLevel.MEDIUM,
                64: riskyLevel.HIGH,
                72: riskyLevel.CRITICAL
            }
        },
        introspect: {
            rotate: {
                2: riskyLevel.LOW,
                4: riskyLevel.MEDIUM,
                6: riskyLevel.HIGH,
                12: riskyLevel.CRITICAL
            },
            generate: {
                // 用户浏览器行为
                attempt: {
                    16: riskyLevel.LOW,
                    24: riskyLevel.MEDIUM,
                    32: riskyLevel.HIGH,
                    64: riskyLevel.CRITICAL
                }
            },
            // 传入了非本App 生成的 IntrospectToken，视为攻击行为
            unmatchedAppId: {
                2: riskyLevel.LOW,
                4: riskyLevel.MEDIUM,
                6: riskyLevel.HIGH,
                12: riskyLevel.CRITICAL
            }
        }
    }
} as const

const dimensionPolicies: Record<string, Record<number, RiskyLevel>> = {
    user: {
        20: riskyLevel.LOW,
        40: riskyLevel.MEDIUM,
        64: riskyLevel.HIGH,
        72: riskyLevel.CRITICAL
    },
    session: {
        16: riskyLevel.LOW,
        32: riskyLevel.MEDIUM,
        48: riskyLevel.HIGH,
        64: riskyLevel.CRITICAL
    },
    app: {
        16: riskyLevel.LOW,
        32: riskyLevel.MEDIUM,
        48: riskyLevel.HIGH,
        64: riskyLevel.CRITICAL
    }
}

const historyDecayWeights = [
    { maxAge: 86400, weight: 1.0 },
    { maxAge: 172800, weight: 0.6 },
    { maxAge: 259200, weight: 0.4 },
    { maxAge: 518400, weight: 0.2 }
]

const ipRiskyThresholds: Array<{ min: number; level: RiskyLevel }> = [
    { min: 13, level: riskyLevel.CRITICAL },
    { min: 9, level: riskyLevel.HIGH },
    { min: 5, level: riskyLevel.MEDIUM },
    { min: 1, level: riskyLevel.LOW },
    { min: 0, level: riskyLevel.NONE }
]

// 类型体操
type IsLeaf<T> = T extends object ? (keyof T extends number ? true : false) : false

type ExtractPaths<T> = T extends object
    ? {
          [K in keyof T]-?: K extends string ? (IsLeaf<T[K]> extends true ? K : `${K}.${ExtractPaths<T[K]>}`) : never
      }[keyof T]
    : never

export type GuardAction = ExtractPaths<typeof actionPolicies>

export interface GuardState {
    banned: boolean
    level: RiskyLevel
    requiresChallenge: boolean
}

export interface GuardDecision extends GuardState {
    allowed: boolean
}

// 主要逻辑实现
class SecureGuardService {
    /**
     * 把单个地址归并成缓存 key 使用的 subject
     *
     * IPv4 为地址本身，IPv6 global unicast 为 /64，其余地址族保持单地址。
     * 解析失败时返回 undefined（调用方按「无状态」处理，绝不拿 undefined 拼 key）。
     */
    private getGuardSubject(ipAddress: string): string | undefined {
        const subjectResult = ipSubject(ipAddress)
        if (!subjectResult.status || !subjectResult.subject) {
            logger.warn('passportguard', 'Failed to derive IP subject from address', { ip: ipAddress })
            return undefined
        }

        return subjectResult.subject
    }

    private resolveActionPolicy(action: GuardAction): Record<number, RiskyLevel> | null {
        const parts = action.split('.')
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let current: any = actionPolicies

        for (const part of parts) {
            if (current == null) return null
            current = current[part]
        }

        if (typeof current !== 'object' || current === null) return null
        if (!Object.keys(current).every((key) => !Number.isNaN(Number(key)))) return null

        return current as Record<number, RiskyLevel>
    }

    private scoreFromPolicy(attempts: number, policy: Record<number, RiskyLevel>): RiskyLevel {
        const thresholds = Object.keys(policy)
            .map(Number)
            .sort((a, b) => a - b)

        let level: RiskyLevel = riskyLevel.NONE
        for (const threshold of thresholds) {
            if (attempts >= threshold) {
                level = policy[threshold] as RiskyLevel
            }
        }

        return level
    }

    private getDimension(action: GuardAction): string {
        return action.split('.')[0]
    }

    private clampLevel(value: number): RiskyLevel {
        return Math.min(Math.max(Math.round(value), riskyLevel.NONE), riskyLevel.CRITICAL) as RiskyLevel
    }

    private toState(level: number): GuardState {
        const normalizedLevel = this.clampLevel(level)

        return {
            banned: normalizedLevel >= riskyLevel.HIGH,
            level: normalizedLevel,
            requiresChallenge: normalizedLevel === riskyLevel.LOW || normalizedLevel === riskyLevel.MEDIUM
        }
    }

    private toDecision(level: number): GuardDecision {
        const state = this.toState(level)
        return {
            ...state,
            allowed: !state.banned && !state.requiresChallenge
        }
    }

    private async getHistoricalIpRiskLevel(ip: string): Promise<RiskyLevel> {
        const historyKey = buildCacheKey('guard.history', { ip })
        const now = Math.floor(Date.now() / 1000)
        const windowStart = now - HISTORY_WINDOW

        try {
            await cache.sortedSetRemoveByScore(historyKey, '-inf', windowStart)

            const records = await cache.sortedSetRangeByScore(historyKey, windowStart, '+inf', true)
            if (records.length === 0) return riskyLevel.NONE

            let score = 0
            for (let i = 0; i < records.length; i += 2) {
                const [levelPart] = records[i].split(':')
                const level = Number(levelPart)
                const timestamp = Number(records[i + 1])

                if (!Number.isFinite(level) || !Number.isFinite(timestamp)) continue

                const age = now - timestamp
                const weight = historyDecayWeights.find((item) => age <= item.maxAge)?.weight ?? 0
                score += level * weight
            }

            return ipRiskyThresholds.find((item) => score >= item.min)?.level ?? riskyLevel.NONE
        } catch (err) {
            logger.warn('passportguard', 'Failed to compute historical IP risk level', { ip, err })
            return riskyLevel.NONE
        }
    }

    private async recordBanHistory(ip: string, level: RiskyLevel): Promise<void> {
        const historyKey = buildCacheKey('guard.history', { ip })
        const now = Math.floor(Date.now() / 1000)
        const member = `${level}:${now}:${Math.random().toString(36).slice(2, 10)}`

        const inserted = await cache.sortedSetAdd(historyKey, now, member)
        if (!inserted) {
            logger.warn('passportguard', 'Failed to append IP ban history', { ip, level })
            return
        }

        await cache.resetExpire(historyKey, HISTORY_TTL)
    }

    public async getGuardState(ip: string): Promise<GuardState> {
        const subject = this.getGuardSubject(ip)
        if (!subject) return this.toState(riskyLevel.NONE)

        const banKey = buildCacheKey('guard.ban', { ip: subject })
        const challengeKey = buildCacheKey('guard.challenge', { ip: subject })

        try {
            const banLevel = await cache.readCache<string>(banKey)
            if (banLevel !== null) {
                return this.toState(Number(banLevel))
            }

            const challengeLevel = await cache.readCache<string>(challengeKey)
            if (challengeLevel !== null) {
                return this.toState(Number(challengeLevel))
            }
        } catch (err) {
            logger.warn('passportguard', 'Failed to read current guard state', { ip: subject, err })
        }

        return this.toState(riskyLevel.NONE)
    }

    public async clearChallengeRequirement(ip: string): Promise<void> {
        const subject = this.getGuardSubject(ip)
        if (!subject) return

        const challengeKey = buildCacheKey('guard.challenge', { ip: subject })
        await cache.removeCache(challengeKey)
    }

    public async evaluateAction(action: GuardAction): Promise<GuardDecision> {
        try {
            const context = ContextService.getGlobalContext()
            const rawIp = context?.ipAddress
            const challengeEnabled = context?.challengeEnabled !== false
            const challengeVerified = context?.challengeVerified === true

            if (!rawIp) return this.toDecision(riskyLevel.NONE)

            // 统一归并成 subject：后续所有 key 都基于它，读写口径不会漂移
            const ip = this.getGuardSubject(rawIp)
            if (!ip) return this.toDecision(riskyLevel.NONE)

            const currentState = await this.getGuardState(ip)
            if (currentState.banned) {
                logger.debug('service/passportguard', 'IP is currently banned', { ip })
                return { ...currentState, allowed: false }
            }

            if (challengeEnabled && currentState.requiresChallenge && !challengeVerified) {
                logger.debug('service/passportguard', 'IP requires challenge verification', { ip })
                return { ...currentState, allowed: false }
            }

            const actionPolicy = this.resolveActionPolicy(action)
            if (!actionPolicy) {
                logger.warn('passportguard', 'No policy found for action', { action })
                return this.toDecision(riskyLevel.NONE)
            }

            const actionKey = buildCacheKey('guard.action', { ip, action })
            const actionAttempts = await cache.increment(actionKey, WINDOW_TTL)
            const actionLevel = this.scoreFromPolicy(actionAttempts, actionPolicy)

            const dimension = this.getDimension(action)
            const dimensionKey = buildCacheKey('guard.dimension', { ip, dimension })
            const dimensionAttempts = await cache.increment(dimensionKey, WINDOW_TTL)
            const dimensionPolicy = dimensionPolicies[dimension]
            const dimensionLevel = dimensionPolicy
                ? this.scoreFromPolicy(dimensionAttempts, dimensionPolicy)
                : riskyLevel.NONE

            const baseLevel = this.clampLevel(
                Math.max(dimensionLevel, actionLevel) * 0.7 + ((dimensionLevel + actionLevel) / 2) * 0.3
            )

            let finalLevel = baseLevel
            if (baseLevel >= riskyLevel.MEDIUM) {
                const historicalLevel = await this.getHistoricalIpRiskLevel(ip)
                finalLevel = this.clampLevel(baseLevel * (1 + historicalLevel * 0.15))
            }

            const banKey = buildCacheKey('guard.ban', { ip })
            const challengeKey = buildCacheKey('guard.challenge', { ip })

            if (finalLevel >= riskyLevel.HIGH) {
                const ttl = banDurations[finalLevel] ?? banDurations[riskyLevel.HIGH] ?? 1800
                await cache.insertCache(banKey, finalLevel.toString(), ttl)
                await cache.removeCache(challengeKey)
                await this.recordBanHistory(ip, finalLevel)
            } else if (finalLevel >= riskyLevel.LOW) {
                await cache.insertCache(challengeKey, finalLevel.toString(), CHALLENGE_TTL)
            }

            const state = this.toState(finalLevel)
            return {
                ...state,
                allowed: !state.banned && (!state.requiresChallenge || !challengeEnabled || challengeVerified)
            }
        } catch (err) {
            logger.warn('passportguard', 'Failed to evaluate guard action, defaulting to allow', { action, err })
            return this.toDecision(riskyLevel.NONE)
        }
    }

    public async count(action: GuardAction): Promise<void> {
        try {
            await this.evaluateAction(action)
        } catch (err) {
            logger.warn('passportguard', 'Failed to record guard action', { action, err })
        }
    }
}

export const PassportGuard = new SecureGuardService()
