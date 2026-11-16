import { AppIdentityScopeHelper } from '@util/appScopeHelper.util'

describe('AppIdentityScopeHelper', () => {
    describe('normalize', () => {
        it('should return none when input is null, undefined or empty', () => {
            expect(AppIdentityScopeHelper.normalize(undefined)).toEqual(['passport:identity:none'])
            expect(AppIdentityScopeHelper.normalize(null)).toEqual(['passport:identity:none'])
            expect(AppIdentityScopeHelper.normalize([])).toEqual(['passport:identity:none'])
            expect(AppIdentityScopeHelper.normalize('not-an-array')).toEqual(['passport:identity:none'])
        })

        it('should return none when input contains non-standard scopes', () => {
            expect(AppIdentityScopeHelper.normalize(['invalid:scope'])).toEqual(['passport:identity:none'])
            expect(AppIdentityScopeHelper.normalize(['passport:identity:basic', 'hack:admin'])).toEqual([
                'passport:identity:none'
            ])
            expect(AppIdentityScopeHelper.normalize(['passport:unknown'])).toEqual(['passport:identity:none'])
        })

        it('should return full when both basic and full are passed', () => {
            expect(AppIdentityScopeHelper.normalize(['passport:identity:basic', 'passport:identity:full'])).toEqual([
                'passport:identity:full'
            ])
            expect(
                AppIdentityScopeHelper.normalize([
                    'passport:identity:basic',
                    'passport:identity:full',
                    'passport:identity:email'
                ])
            ).toEqual(['passport:identity:full', 'passport:identity:email'])
        })

        it('should strip :user or :profile suffix and normalize', () => {
            expect(AppIdentityScopeHelper.normalize(['passport:identity:basic:user'])).toEqual([
                'passport:identity:basic'
            ])
            expect(AppIdentityScopeHelper.normalize(['passport:identity:full:profile'])).toEqual([
                'passport:identity:full'
            ])
        })

        it('should preserve valid extensions and supply none if base is missing', () => {
            expect(AppIdentityScopeHelper.normalize(['passport:identity:email'])).toEqual([
                'passport:identity:none',
                'passport:identity:email'
            ])
            expect(AppIdentityScopeHelper.normalize(['passport:identity:real_id'])).toEqual([
                'passport:identity:none',
                'passport:identity:real_id'
            ])
        })

        it('should sort extensions deterministically regardless of input order', () => {
            const inputOrder1 = ['passport:identity:real_id', 'passport:identity:basic', 'passport:identity:email']
            const inputOrder2 = ['passport:identity:email', 'passport:identity:real_id', 'passport:identity:basic']
            const expected = ['passport:identity:basic', 'passport:identity:email', 'passport:identity:real_id']
            expect(AppIdentityScopeHelper.normalize(inputOrder1)).toEqual(expected)
            expect(AppIdentityScopeHelper.normalize(inputOrder2)).toEqual(expected)
        })
    })

    describe('isEqual', () => {
        it('should return true for identical scopes in different order or with suffixes', () => {
            expect(
                AppIdentityScopeHelper.isEqual(
                    ['passport:identity:basic', 'passport:identity:email'],
                    ['passport:identity:email', 'passport:identity:basic:user']
                )
            ).toBe(true)
        })

        it('should return true when both resolve to none', () => {
            expect(AppIdentityScopeHelper.isEqual([], undefined)).toBe(true)
            expect(AppIdentityScopeHelper.isEqual(['invalid:scope'], ['another:invalid'])).toBe(true)
        })

        it('should return false when scopes differ', () => {
            expect(AppIdentityScopeHelper.isEqual(['passport:identity:basic'], ['passport:identity:full'])).toBe(false)
            expect(
                AppIdentityScopeHelper.isEqual(
                    ['passport:identity:basic'],
                    ['passport:identity:basic', 'passport:identity:email']
                )
            ).toBe(false)
        })
    })

    describe('verify', () => {
        it('should return true for valid single base scope', () => {
            expect(AppIdentityScopeHelper.verify(['passport:identity:basic'])).toBe(true)
            expect(AppIdentityScopeHelper.verify(['passport:identity:full'])).toBe(true)
            expect(AppIdentityScopeHelper.verify(['passport:identity:none'])).toBe(true)
        })

        it('should return true for base scope with valid extension', () => {
            expect(AppIdentityScopeHelper.verify(['passport:identity:basic', 'passport:identity:email'])).toBe(true)
            expect(
                AppIdentityScopeHelper.verify([
                    'passport:identity:full',
                    'passport:identity:email',
                    'passport:identity:real_id'
                ])
            ).toBe(true)
        })

        it('should return false for invalid or multiple base scopes (exclusive)', () => {
            expect(AppIdentityScopeHelper.verify(['passport:identity:basic', 'passport:identity:full'])).toBe(false)
            expect(AppIdentityScopeHelper.verify(['passport:identity:none', 'passport:identity:basic'])).toBe(false)
            expect(AppIdentityScopeHelper.verify([])).toBe(false)
            expect(AppIdentityScopeHelper.verify(['unknown:scope'])).toBe(false)
        })
    })

    describe('has', () => {
        it('should return true if target is none', () => {
            expect(AppIdentityScopeHelper.has(['passport:identity:basic'], 'passport:identity:none')).toBe(true)
        })

        it('should allow full to cover basic', () => {
            expect(AppIdentityScopeHelper.has(['passport:identity:full'], 'passport:identity:basic')).toBe(true)
            expect(AppIdentityScopeHelper.has(['passport:identity:basic'], 'passport:identity:full')).toBe(false)
        })

        it('should check extensions accurately', () => {
            expect(
                AppIdentityScopeHelper.has(
                    ['passport:identity:basic', 'passport:identity:email'],
                    'passport:identity:email'
                )
            ).toBe(true)
            expect(AppIdentityScopeHelper.has(['passport:identity:basic'], 'passport:identity:email')).toBe(false)
            expect(AppIdentityScopeHelper.has(['passport:identity:full'], 'passport:identity:real_id')).toBe(false)
        })
    })

    describe('buildRequiredData', () => {
        const mockUserFull = {
            status: 'active' as const,
            displayName: '可怜喵',
            role: 'member' as const,
            username: 'usr_8f3a1b',
            email: 'korin@miaomc.cn',
            profiles: [
                {
                    status: 'active' as const,
                    isPrimary: true,
                    player: {
                        uuid: 'uuid-1234',
                        name: 'KumaKorin',
                        role: 'member' as const
                    }
                }
            ]
        }

        const mockProfileFull = {
            status: 'active' as const,
            isPrimary: true,
            player: {
                uuid: 'uuid-5678',
                name: 'AlexMC',
                role: 'owner' as const
            }
        }

        it('should return null for none scope', () => {
            expect(
                AppIdentityScopeHelper.buildRequiredData('user', ['passport:identity:none'], mockUserFull)
            ).toBeNull()
            expect(
                AppIdentityScopeHelper.buildRequiredData('profile', ['passport:identity:none'], mockProfileFull)
            ).toBeNull()
        })

        it('should return basic user data without email if not granted', () => {
            const result = AppIdentityScopeHelper.buildRequiredData('user', ['passport:identity:basic'], mockUserFull)
            expect(result).toEqual({
                displayName: '可怜喵'
            })
        })

        it('should return basic user data with email if email scope is granted', () => {
            const result = AppIdentityScopeHelper.buildRequiredData(
                'user',
                ['passport:identity:basic', 'passport:identity:email'],
                mockUserFull
            )
            expect(result).toEqual({
                displayName: '可怜喵',
                email: 'korin@miaomc.cn'
            })
        })

        it('should return full user data for full scope', () => {
            const result = AppIdentityScopeHelper.buildRequiredData('user', ['passport:identity:full'], mockUserFull)
            expect(result).toEqual(mockUserFull)
        })

        it('should return basic profile data (only player uuid and name) for basic scope', () => {
            const result = AppIdentityScopeHelper.buildRequiredData(
                'profile',
                ['passport:identity:basic'],
                mockProfileFull
            )
            expect(result).toEqual({
                player: {
                    uuid: 'uuid-5678',
                    name: 'AlexMC'
                }
            })
        })

        it('should return full profile data for full scope', () => {
            const result = AppIdentityScopeHelper.buildRequiredData(
                'profile',
                ['passport:identity:full'],
                mockProfileFull
            )
            expect(result).toEqual(mockProfileFull)
        })
    })
})
