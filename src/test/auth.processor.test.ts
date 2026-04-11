import { processUserUpdate } from '@processor/auth.processor'
import { updateUserPasswd } from '@service/auth.service'
import { checkPasswd } from '@service/passwd.service'
import { findUser, updateUserSettings } from '@service/user.service'
import { isEmail, structuredReturn } from '@util/common.util'

jest.mock('@service/auth.service', () => ({
    updateUserPasswd: jest.fn(),
    verifyPasswd: jest.fn()
}))

jest.mock('@service/passwd.service', () => ({
    checkPasswd: jest.fn()
}))

jest.mock('@service/user.service', () => ({
    createUser: jest.fn(),
    findUser: jest.fn(),
    findUserWithProfiles: jest.fn(),
    generateUsername: jest.fn(),
    updateUserSettings: jest.fn()
}))

jest.mock('@processor/session.processor', () => ({
    processSessionGeneration: jest.fn()
}))

jest.mock('@service/mailer.service', () => ({
    sendEmail: jest.fn(),
    sendOTPEmail: jest.fn(),
    verifyOTP: jest.fn()
}))

jest.mock('@service/player.service', () => ({
    findPlayer: jest.fn()
}))

jest.mock('@service/session.service', () => ({
    updateSession: jest.fn()
}))

jest.mock('@service/ticket.service', () => ({
    findTicket: jest.fn(),
    updateTicketData: jest.fn()
}))

jest.mock('@util/common.util', () => {
    const actual = jest.requireActual('@util/common.util')
    return {
        ...actual,
        isEmail: jest.fn()
    }
})

jest.mock('@util/logger.util', () => ({
    logger: {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn()
    }
}))

const mockCheckPasswd = checkPasswd as jest.MockedFunction<typeof checkPasswd>
const mockUpdateUserPasswd = updateUserPasswd as jest.MockedFunction<typeof updateUserPasswd>
const mockFindUser = findUser as jest.MockedFunction<typeof findUser>
const mockUpdateUserSettings = updateUserSettings as jest.MockedFunction<typeof updateUserSettings>
const mockIsEmail = isEmail as jest.MockedFunction<typeof isEmail>

type FindUserData = NonNullable<Awaited<ReturnType<typeof findUser>>['data']>

const buildMockFoundUser = (id: string): FindUserData => ({
    id,
    status: 'ACTIVE',
    statusReason: null,
    email: `${id}@example.com`,
    username: `user_${id}`,
    displayName: `Display ${id}`,
    globalRole: 'MEMBER',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    lastLoginAt: null,
    deletedAt: null
})

describe('auth.processor processUserUpdate', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    it('returns error when no valid field is provided', async () => {
        const result = await processUserUpdate('user-1', {})

        expect(result).toEqual(structuredReturn(false, 400, 'No valid fields to update'))
    })

    it('returns error when more than one field is provided', async () => {
        const result = await processUserUpdate('user-1', {
            email: 'user@example.com',
            displayName: 'Tester'
        })

        expect(result).toEqual(structuredReturn(false, 400, 'Only one field can be updated at a time'))
        expect(mockUpdateUserSettings).not.toHaveBeenCalled()
        expect(mockUpdateUserPasswd).not.toHaveBeenCalled()
    })

    it('updates email when email is valid and not taken', async () => {
        mockIsEmail.mockReturnValueOnce({ status: true })
        mockFindUser.mockResolvedValueOnce(structuredReturn(false, 404, 'User not found'))
        mockUpdateUserSettings.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))

        const result = await processUserUpdate('user-1', { email: 'new@example.com' })

        expect(result).toEqual(structuredReturn(true, 200, 'User updated successfully'))
        expect(mockUpdateUserSettings).toHaveBeenCalledWith('user-1', { email: 'new@example.com' })
    })

    it('returns error when new email equals current user email', async () => {
        mockIsEmail.mockReturnValueOnce({ status: true })
        mockFindUser.mockResolvedValueOnce(structuredReturn(true, 200, 'User found', buildMockFoundUser('user-1')))

        const result = await processUserUpdate('user-1', { email: 'same@example.com' })

        expect(result).toEqual(structuredReturn(false, 400, 'New email is the same as the current email'))
        expect(mockUpdateUserSettings).not.toHaveBeenCalled()
    })

    it('returns error when new email belongs to another user', async () => {
        mockIsEmail.mockReturnValueOnce({ status: true })
        mockFindUser.mockResolvedValueOnce(structuredReturn(true, 200, 'User found', buildMockFoundUser('user-2')))

        const result = await processUserUpdate('user-1', { email: 'taken@example.com' })

        expect(result).toEqual(structuredReturn(false, 400, 'Invalid email'))
        expect(mockUpdateUserSettings).not.toHaveBeenCalled()
    })

    it('accepts display_name and maps to displayName update', async () => {
        mockUpdateUserSettings.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))

        const result = await processUserUpdate('user-1', { display_name: 'New Name' })

        expect(result).toEqual(structuredReturn(true, 200, 'User updated successfully'))
        expect(mockUpdateUserSettings).toHaveBeenCalledWith('user-1', { displayName: 'New Name' })
    })

    it('updates password when password is valid', async () => {
        mockCheckPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
        mockUpdateUserPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))

        const result = await processUserUpdate('user-1', { password: 'StrongPass123!' })

        expect(result).toEqual(structuredReturn(true, 200, 'User updated successfully'))
        expect(mockUpdateUserPasswd).toHaveBeenCalledWith('id', 'user-1', 'StrongPass123!')
    })
})
