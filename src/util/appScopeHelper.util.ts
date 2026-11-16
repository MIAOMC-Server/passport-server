import { SubjectType } from '@generated/prisma/enums'
import { AppScope, ScopeRequired } from '@passport-types/appScopes.type'

type IdentityScope = Extract<AppScope, `passport:identity:${string}`>

export type IdentityFullData<sType extends SubjectType> = ScopeRequired<`passport:identity:full:${sType}`>
export type IdentityResolvedData<sType extends SubjectType> =
    ScopeRequired<`passport:identity:${'basic' | 'full'}:${sType}`> | null

class AppIdentityScopeHelperClass {
    private readonly baseScopes: readonly IdentityScope[]
    private readonly extensionScopes: readonly IdentityScope[]
    private readonly standardScopes: readonly IdentityScope[]

    constructor() {
        this.baseScopes = ['passport:identity:none', 'passport:identity:basic', 'passport:identity:full'] as const
        this.extensionScopes = ['passport:identity:email', 'passport:identity:real_id'] as const
        this.standardScopes = [...this.baseScopes, ...this.extensionScopes]
    }

    public isValidScope(scope: unknown): scope is string {
        if (typeof scope !== 'string') return false
        const stripped = scope.trim().replace(/:(user|profile)$/, '')
        return (this.standardScopes as readonly string[]).includes(stripped)
    }

    public stripSubjectSuffix(scope: string): string {
        return scope.trim().replace(/:(user|profile)$/, '')
    }

    public normalize(scopes?: unknown): AppScope[] {
        if (!Array.isArray(scopes) || scopes.length === 0) return ['passport:identity:none']
        if (scopes.some((s) => !this.isValidScope(s))) return ['passport:identity:none']

        const list = Array.from(new Set(scopes.map((s) => this.stripSubjectSuffix(s as string))))

        const baseScope = (() => {
            if (list.includes('passport:identity:full')) return 'passport:identity:full'
            if (list.includes('passport:identity:basic')) return 'passport:identity:basic'
            return 'passport:identity:none'
        })() as IdentityScope

        const extensions = (this.extensionScopes as readonly IdentityScope[]).filter((s) => list.includes(s))

        return [baseScope, ...extensions]
    }

    public isEqual(scopesA?: unknown, scopesB?: unknown): boolean {
        const normA = this.normalize(scopesA)
        const normB = this.normalize(scopesB)
        if (normA.length !== normB.length) return false
        return normA.every((s, i) => s === normB[i])
    }

    public verify(scopes?: unknown): boolean {
        if (!Array.isArray(scopes) || scopes.length === 0) return false
        if (scopes.some((s) => !this.isValidScope(s))) return false

        const list = Array.from(new Set(scopes.map((s) => this.stripSubjectSuffix(s as string))))
        const baseCount = list.filter((s) => (this.baseScopes as readonly string[]).includes(s)).length

        return baseCount === 1
    }

    public has(grantedScopes: (AppScope | string)[], targetScope: AppScope | string): boolean {
        const granted = this.normalize(grantedScopes)
        const target = this.stripSubjectSuffix(targetScope)

        if (target === 'passport:identity:none') return true
        if (target === 'passport:identity:basic') {
            return granted.includes('passport:identity:basic') || granted.includes('passport:identity:full')
        }
        return granted.includes(target as AppScope)
    }

    /**
     * 根据 subjectType 和 scopes，从全量数据（fullData）中投影裁剪出所需的 identity 数据
     */
    public buildRequiredData<TSubject extends SubjectType>(
        subjectType: TSubject,
        scopes: (AppScope | string)[],
        fullData: IdentityFullData<TSubject>
    ): IdentityResolvedData<TSubject> {
        const normalized = this.normalize(scopes)
        const hasFull = normalized.includes('passport:identity:full')
        const hasBasic = normalized.includes('passport:identity:basic')
        const hasEmail = normalized.includes('passport:identity:email')

        // 1. none 级别直接返回 null
        if (!hasFull && !hasBasic) {
            return null
        }

        // 2. User 模式投影
        if (subjectType === 'user') {
            const user = fullData as ScopeRequired<'passport:identity:full:user'>
            if (hasFull) {
                return user as IdentityResolvedData<TSubject>
            }

            // basic 模式：只保留 displayName（带 fallback 保底），按需附带 email
            const result: ScopeRequired<'passport:identity:basic:user'> = {
                displayName: user.displayName || user.username,
                ...(hasEmail && user.email ? { email: user.email } : {})
            }
            return result as IdentityResolvedData<TSubject>
        }

        // 3. Profile 模式投影
        if (subjectType === 'profile') {
            const profile = fullData as ScopeRequired<'passport:identity:full:profile'>
            if (hasFull) {
                return profile as IdentityResolvedData<TSubject>
            }

            // basic 模式：只保留 player.uuid 和 player.name
            const result: ScopeRequired<'passport:identity:basic:profile'> = {
                player: {
                    uuid: profile.player.uuid,
                    name: profile.player.name
                }
            }
            return result as IdentityResolvedData<TSubject>
        }

        return null
    }
}

// 导出单例实例供业务使用
export const AppIdentityScopeHelper = new AppIdentityScopeHelperClass()
