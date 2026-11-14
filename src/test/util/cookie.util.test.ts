import { clearSecureCookie, setSecureCookie, SetSecureCookieConfig } from '@util/cookie.util'
import { FastifyReply } from 'fastify'

// Mock 掉获取配置的工具，强制模拟生产环境以测试 secure 属性
jest.mock('@util/getConfig.util', () => ({
    appConfig: jest.fn().mockReturnValue(true)
}))

describe('Cookie Util', () => {
    let mockReply: FastifyReply

    beforeEach(() => {
        // 模拟一个 FastifyReply 实例，并让内部方法支持链式调用 (ReturnThis)
        mockReply = {
            setCookie: jest.fn().mockReturnThis(),
            clearCookie: jest.fn().mockReturnThis()
        } as unknown as FastifyReply
    })

    afterEach(() => {
        jest.clearAllMocks()
    })

    it('如果未提供 maxAgeSec，应该使用 cookieMaxAgeMap 中的默认值', () => {
        setSecureCookie(mockReply, {
            name: 'passport-session',
            value: 'test-token'
        })

        expect(mockReply.setCookie).toHaveBeenCalledWith(
            'passport-session',
            'test-token',
            expect.objectContaining({
                maxAge: 14 * 24 * 3600, // 自动带出 14 天
                secure: true,
                signed: true,
                sameSite: 'lax',
                httpOnly: true,
                path: '/'
            })
        )
    })

    it('如果提供了 maxAgeSec 数据，且映射表中也有，应当优先使用提供的 maxAgeSec', () => {
        setSecureCookie(mockReply, {
            name: 'bind-session',
            value: 'test-bind',
            maxAgeSec: 100 // 传入自定义的 100s
        })

        expect(mockReply.setCookie).toHaveBeenCalledWith(
            'bind-session',
            'test-bind',
            expect.objectContaining({
                maxAge: 100 // 成功覆盖 30 分钟默认值
            })
        )
    })

    it('如果映射表中对应的值为 Permanent，应当解析为预设的 10 年', () => {
        setSecureCookie(mockReply, {
            name: 'miaomc-global-profile',
            value: 'profile-xyz'
        })

        expect(mockReply.setCookie).toHaveBeenCalledWith(
            'miaomc-global-profile',
            'profile-xyz',
            expect.objectContaining({
                maxAge: 10 * 365 * 24 * 3600
            })
        )
    })

    it('如果 maxAgeSec 显式传入 Permanent，也应该正确解析为 10 年', () => {
        setSecureCookie(mockReply, {
            name: 'passport-session', // 默认是 14 天
            value: 'session-xyz',
            maxAgeSec: 'Permanent' // 外部强制设置永久
        })

        expect(mockReply.setCookie).toHaveBeenCalledWith(
            'passport-session',
            'session-xyz',
            expect.objectContaining({
                maxAge: 10 * 365 * 24 * 3600
            })
        )
    })

    it('对于防御性拦截：如果传入了未知的 Cookie name 且没给 override 时间，应打印错误且提前不执行', () => {
        // 利用 unknown 绕过 TS 的静态类型检查，测试纯运行时的防御逻辑
        const invalidConfig = { name: 'unknown-cookie', value: 'val' } as unknown as SetSecureCookieConfig

        const result = setSecureCookie(mockReply, invalidConfig)

        expect(mockReply.setCookie).not.toHaveBeenCalled()
        expect(result).toBe(mockReply) // 应当原样返回保证链式调用不断
    })

    it('应该能正常下发清空要求', () => {
        clearSecureCookie(mockReply, { name: 'passport-session' })

        expect(mockReply.clearCookie).toHaveBeenCalledWith(
            'passport-session',
            expect.objectContaining({
                path: '/',
                signed: true,
                secure: true,
                sameSite: 'lax'
            })
        )
    })
})
