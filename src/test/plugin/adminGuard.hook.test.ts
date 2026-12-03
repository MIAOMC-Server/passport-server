/* eslint-disable @typescript-eslint/no-explicit-any */
import { UserGlobalRole } from '@generated/prisma/enums'
import { adminGuardHook } from '@plugin/hook/adminGuard.hook'
import { ContextService } from '@service/context.service'
import { structuredResponse } from '@util/common.util'

jest.mock('@util/logger.util', () => ({
    logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }
}))

jest.mock('@service/context.service', () => ({
    ContextService: {
        setGlobalContext: jest.fn()
    }
}))

const makeReq = (url: string, session?: any) =>
    ({
        url,
        method: 'GET',
        session
    }) as any

const makeReply = () => {
    const reply: any = {}
    reply.status = jest.fn(() => reply)
    reply.send = jest.fn(() => reply)
    return reply
}

describe('adminGuardHook', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    describe('Fail-closed behavior regardless of URL prefix', () => {
        it('returns 404 even if URL does not start with /api/v1/admin when session is missing', async () => {
            const req = makeReq('/api/v1/user/me')
            const reply = makeReply()

            await adminGuardHook(req, reply)

            expect(reply.status).toHaveBeenCalledWith(404)
            expect(reply.send).toHaveBeenCalledWith(structuredResponse(false, 404, 'Not Found'))
            expect(ContextService.setGlobalContext).not.toHaveBeenCalled()
        })

        it('returns 404 for non-admin role regardless of URL casing or prefix', async () => {
            const req = makeReq('/API/V1/ADMIN/users', {
                data: {
                    userId: 'user-member-id',
                    globalRole: UserGlobalRole.member
                }
            })
            const reply = makeReply()

            await adminGuardHook(req, reply)

            expect(reply.status).toHaveBeenCalledWith(404)
            expect(reply.send).toHaveBeenCalledWith(structuredResponse(false, 404, 'Not Found'))
            expect(ContextService.setGlobalContext).not.toHaveBeenCalled()
        })
    })

    describe('Session presence check', () => {
        it('returns 404 when session is missing', async () => {
            const req = makeReq('/api/v1/admin/users', undefined)
            const reply = makeReply()

            await adminGuardHook(req, reply)

            expect(reply.status).toHaveBeenCalledWith(404)
            expect(reply.send).toHaveBeenCalledWith(structuredResponse(false, 404, 'Not Found'))
            expect(ContextService.setGlobalContext).not.toHaveBeenCalled()
        })

        it('returns 404 when session data is missing', async () => {
            const req = makeReq('/api/v1/admin/stats', { data: null })
            const reply = makeReply()

            await adminGuardHook(req, reply)

            expect(reply.status).toHaveBeenCalledWith(404)
            expect(reply.send).toHaveBeenCalledWith(structuredResponse(false, 404, 'Not Found'))
            expect(ContextService.setGlobalContext).not.toHaveBeenCalled()
        })
    })

    describe('Role-based access control', () => {
        it('returns 404 when user role is member', async () => {
            const req = makeReq('/api/v1/admin/settings', {
                data: {
                    userId: 'user-member-id',
                    globalRole: UserGlobalRole.member
                }
            })
            const reply = makeReply()

            await adminGuardHook(req, reply)

            expect(reply.status).toHaveBeenCalledWith(404)
            expect(reply.send).toHaveBeenCalledWith(structuredResponse(false, 404, 'Not Found'))
            expect(ContextService.setGlobalContext).not.toHaveBeenCalled()
        })

        it('returns 404 when user role is moderator', async () => {
            const req = makeReq('/api/v1/admin/logs', {
                data: {
                    userId: 'user-mod-id',
                    globalRole: UserGlobalRole.moderator
                }
            })
            const reply = makeReply()

            await adminGuardHook(req, reply)

            expect(reply.status).toHaveBeenCalledWith(404)
            expect(reply.send).toHaveBeenCalledWith(structuredResponse(false, 404, 'Not Found'))
            expect(ContextService.setGlobalContext).not.toHaveBeenCalled()
        })

        it('allows access and sets admin context without overwriting userId when user role is staff', async () => {
            const req = makeReq('/api/v1/admin/users', {
                data: {
                    userId: 'staff-user-id',
                    globalRole: UserGlobalRole.staff
                }
            })
            const reply = makeReply()

            await adminGuardHook(req, reply)

            expect(reply.status).not.toHaveBeenCalled()
            expect(reply.send).not.toHaveBeenCalled()
            expect(ContextService.setGlobalContext).toHaveBeenCalledWith({
                isAdminOperation: true,
                operatorId: 'staff-user-id'
            })
        })

        it('allows access and sets admin context without overwriting userId when user role is owner', async () => {
            const req = makeReq('/api/v1/admin/system', {
                data: {
                    userId: 'owner-user-id',
                    globalRole: UserGlobalRole.owner
                }
            })
            const reply = makeReply()

            await adminGuardHook(req, reply)

            expect(reply.status).not.toHaveBeenCalled()
            expect(reply.send).not.toHaveBeenCalled()
            expect(ContextService.setGlobalContext).toHaveBeenCalledWith({
                isAdminOperation: true,
                operatorId: 'owner-user-id'
            })
        })
    })
})
