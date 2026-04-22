import { findPlayerEmail } from '@service/player.service'
import { findUserEmail } from '@service/user.service'
import { structuredReturn } from '@util/common.util'

class MailMaskService {
    generateMaskedEmail(identifier: 'playerUUID' | 'userID', value: string) {
        if (!identifier || !value) return structuredReturn(false, 400, 'Identifier and value are required')

        let mailMask: string
        if (identifier === 'playerUUID') {
            mailMask = `${value}.player@passport.miaomc.cn`
        } else {
            mailMask = `${value}.user@passport.miaomc.cn`
        }

        return structuredReturn(true, 200, 'Mail mask generated successfully', mailMask)
    }

    async findRealEmail(maskedEmail: string) {
        const pattern = /^([a-f0-9-]+)\.(player|user)@passport\.miaomc\.cn$/
        const match = maskedEmail.match(pattern)
        if (!match) {
            return structuredReturn(false, 400, 'Invalid masked email format')
        }

        const identifier = match[2] === 'player' ? 'player' : 'user'
        const value = match[1]

        let realEmail: string
        if (identifier === 'player') {
            const playerUUID = value
            const findUser = await findPlayerEmail(playerUUID)
            if (!findUser.status || !findUser.data) {
                return structuredReturn(false, findUser.code || 500, findUser.message || 'Error retrieving real email')
            }
            realEmail = findUser.data
        } else {
            const userID = value
            const findUser = await findUserEmail(userID)
            if (!findUser.status || !findUser.data) {
                return structuredReturn(false, findUser.code || 500, findUser.message || 'Error retrieving real email')
            }
            realEmail = findUser.data
        }

        return structuredReturn(true, 200, 'Real email retrieved successfully', realEmail)
    }
}
export const mailMask = new MailMaskService()
