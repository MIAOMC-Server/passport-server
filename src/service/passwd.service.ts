import { structuredReturn } from '@util/common.util'
import { appConfig } from '@util/getConfig.util'
import { logger } from '@util/logger.util'
import bcrypt from 'bcrypt'

export const checkPasswd = async (passwd: string) => {
    logger.debug('service/passwd', 'checking user passwd', { passwd: '[REDACTED]' })

    try {
        if (passwd.length < 8 || passwd.length > 64) {
            return structuredReturn(false, 400, 'Invalid password length')
        }

        let passwdScore = {
            score: 0,
            lowercase: false,
            uppercase: false,
            number: false,
            unusualChar: false
        }

        const allowedPattern = /^[a-zA-Z0-9!@#$%^&*()_+\-=.]+$/
        if (!allowedPattern.test(passwd)) {
            return structuredReturn(
                false,
                400,
                'Invalid password characters \nOnly support letters, numbers and !@#$%^&*()_+-.='
            )
        }

        const lowercasePattern = { name: 'lowercase', regex: /[a-z]/ }
        const uppercasePattern = { name: 'uppercase', regex: /[A-Z]/ }
        const numberPattern = { name: 'number', regex: /[0-9]/ }
        const unusualCharPattern = { name: 'unusualChar', regex: /[!@#$%^&*()_+\-=.]/ }

        const patterns = [lowercasePattern, uppercasePattern, numberPattern, unusualCharPattern]

        patterns.forEach((pattern) => {
            if (pattern.regex.test(passwd)) {
                const patternName = pattern.name as keyof typeof passwdScore
                if (patternName !== 'score') {
                    if (!passwdScore[patternName]) {
                        passwdScore.score++
                        passwdScore[patternName] = true
                    }
                }
            }
        })

        if (passwdScore.score < 3) {
            return structuredReturn(false, 400, 'Password is too weak', passwdScore)
        }

        return structuredReturn(true, 200, 'Valid password', passwdScore)
    } catch (err) {
        logger.error('service/passwd', 'Error checking user passwd', err)
        return structuredReturn(false, 500, 'Internal validation error')
    }
}

export const hashPasswd = async (passwd: string) => {
    logger.debug('service/passwd', 'hashing user passwd', { passwd: '[REDACTED]' })

    try {
        const checkResult = await checkPasswd(passwd)
        if (!checkResult.status) return structuredReturn(false, 500, checkResult.message)

        const saltRounds = appConfig('HASH_SALT_ROUNDS', 'number', 10) as number

        const hashedPasswd = await bcrypt.hash(passwd, saltRounds)
        return structuredReturn(true, 200, 'Passwd hashed successfully', hashedPasswd)
    } catch (err) {
        logger.error('service/passwd', 'Error hashing user passwd', err)
        return structuredReturn(false, 500, 'Internal hashing error')
    }
}
