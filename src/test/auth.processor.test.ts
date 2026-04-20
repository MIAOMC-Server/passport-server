import { processUserUpdate } from '@processor/auth.processor'
import { updateUserPasswd, verifyPasswd } from '@service/auth.service'
import { sendNotificationEmail, verifyOTP } from '@service/mailer.service'
import { findUser, findUserEmail, updateUserSettings } from '@service/user.service'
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
    findUserEmail: jest.fn(),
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
    sendNotificationEmail: jest.fn(),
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

const mockVerifyPasswd = verifyPasswd as jest.MockedFunction<typeof verifyPasswd>
const mockFindUser = findUser as jest.MockedFunction<typeof findUser>
const mockFindUserEmail = findUserEmail as jest.MockedFunction<typeof findUserEmail>
const mockUpdateUserSettings = updateUserSettings as jest.MockedFunction<typeof updateUserSettings>
const mockUpdateUserPasswd = updateUserPasswd as jest.MockedFunction<typeof updateUserPasswd>
const mockIsEmail = isEmail as jest.MockedFunction<typeof isEmail>
const mockVerifyOTP = verifyOTP as jest.MockedFunction<typeof verifyOTP>
const mockSendNotificationEmail = sendNotificationEmail as jest.MockedFunction<typeof sendNotificationEmail>

describe('auth.processor processUserUpdate', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    it('returns error when no valid field is provided', async () => {
        const result = await processUserUpdate('user-1', {})

        expect(result).toEqual(structuredReturn(false, 400, 'No data provided for update'))
    })

    it('returns error when more than one field is provided', async () => {
        const result = await processUserUpdate('user-1', {
            email: 'user@example.com',
            display_name: 'Tester'
        })

        expect(result).toEqual(structuredReturn(false, 400, 'Only one field can be updated at a time'))
        expect(mockUpdateUserSettings).not.toHaveBeenCalled()
        expect(mockUpdateUserPasswd).not.toHaveBeenCalled()
    })

    it('updates email when email is valid and not taken', async () => {
        mockIsEmail.mockReturnValueOnce({ status: true })
        mockFindUser.mockResolvedValueOnce(structuredReturn(false, 404, 'User not found'))
        mockFindUserEmail.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', 'old@example.com'))
        mockUpdateUserSettings.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
        mockVerifyPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'Password verified', { compare: true }))
        mockVerifyOTP.mockResolvedValueOnce(structuredReturn(true, 200, 'OTP verified'))
        mockSendNotificationEmail.mockResolvedValueOnce(structuredReturn(true, 200, 'Notification sent'))

        const result = await processUserUpdate(
            'user-1',
            { email: 'new@example.com' },
            { password: 'CurrentPass1', OTP: '1234' }
        )

        expect(result).toEqual(structuredReturn(true, 200, 'User updated successfully'))
        expect(mockUpdateUserSettings).toHaveBeenCalledWith('user-1', { email: 'new@example.com' })
    })

    it('accepts display_name and maps to displayName update', async () => {
        mockUpdateUserSettings.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))

        const result = await processUserUpdate('user-1', { display_name: 'New Name' })

        expect(result).toEqual(structuredReturn(true, 200, 'User updated successfully'))
        expect(mockUpdateUserSettings).toHaveBeenCalledWith('user-1', { displayName: 'New Name' })
    })
})
