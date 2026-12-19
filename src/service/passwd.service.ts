import { argon2, createConcurrencyLimiter } from '@util/argon2.util'
import { structuredReturn } from '@util/common.util'
import { logger } from '@util/logger.util'
import bcrypt from 'bcryptjs'

// 纯 JS bcryptjs 运行在主线程分片上，限制存量 bcrypt 校验并发避免拖慢整个事件循环
const legacyBcryptLimiter = createConcurrencyLimiter(
    () => 2,
    () => 32,
    'Legacy bcrypt concurrency queue is full'
)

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

        const hashedPasswd = await argon2.hash(passwd)
        return structuredReturn(true, 200, 'Passwd hashed successfully', hashedPasswd)
    } catch (err) {
        logger.error('service/passwd', 'Error hashing user passwd', err)
        return structuredReturn(false, 500, 'Internal hashing error')
    }
}

const passwdType = (passwd: string) => {
    if (/^\$2[aby]\$/.test(passwd)) return 'bcrypt'
    if (passwd.startsWith('$argon2')) return 'argon2'
    return 'unknown'
}

export const comparePasswd = async (passwd: string, hashedPasswd: string) => {
    logger.debug('service/passwd', 'comparing user passwd', { passwd: '[REDACTED]', hashedPasswd: '[REDACTED]' })

    try {
        // 检测密码类型
        const getPasswdType = passwdType(hashedPasswd)
        if (getPasswdType === 'unknown')
            return structuredReturn(false, 500, 'Unknown hashed password type, please contact the administrator')

        // 根据密码类型进行比较
        let isMatch: boolean = false
        if (getPasswdType === 'bcrypt') {
            isMatch = await legacyBcryptLimiter.run(() => bcrypt.compare(passwd, hashedPasswd))
        } else if (getPasswdType === 'argon2') {
            if (!argon2.isValidHash(hashedPasswd)) {
                logger.error('service/passwd', 'Corrupted or unsupported Argon2 password hash format')
                return structuredReturn(false, 500, 'Unknown hashed password type, please contact the administrator')
            }
            isMatch = await argon2.compare(passwd, hashedPasswd)
        }

        if (!isMatch) return structuredReturn(false, 401, 'Incorrect password')

        const needUpdate = getPasswdType === 'bcrypt' || argon2.needsRehash(hashedPasswd)
        let newHash: string | undefined
        if (needUpdate) {
            try {
                newHash = await argon2.hash(passwd)
            } catch (rehashErr) {
                logger.warn('service/passwd', 'Failed to generate upgraded argon2id hash during comparison', {
                    error: rehashErr
                })
            }
        }

        return structuredReturn(true, 200, 'Password comparison successful', {
            isMatch,
            hashMethod: getPasswdType,
            needUpdate,
            newHash
        })
    } catch (err) {
        logger.error('service/passwd', 'Error comparing user passwd', err)
        return structuredReturn(false, 500, 'Internal comparison error')
    }
}

export const dummyComparePasswd = async (passwd: string) => {
    logger.debug('service/passwd', 'running dummy password comparison', { passwd: '[REDACTED]' })

    try {
        await argon2.dummyCompare(passwd)
    } catch (err) {
        logger.error('service/passwd', 'Error running dummy password comparison', err)
    }
    return false as const
}
