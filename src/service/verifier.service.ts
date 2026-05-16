import { isJSON, structuredReturn } from '@util/common.util'
import { VerifierPrivateKey } from '@util/getConfig.util'
import { logger } from '@util/logger.util'
import crypto, { createDecipheriv } from 'crypto'

export enum VerifierActions {
    Login = 'login',
    ResetPassword = 'reset_password',
    BindPlayer = 'bind_player',
    Conflict = 'conflict'
}

interface AESDecryptorOption {
    algorithm: string
    iv: string
    authTag: string
}

interface RawJSON {
    encryptedKey: string
    iv: string
    algorithmVersion: number
    encryptedData: string
    authTag: string
}

export class VerifierDecryptor {
    private privateKey: string

    constructor() {
        this.privateKey = VerifierPrivateKey
    }

    async Decryptor(rawBase64: string) {
        try {
            // 1.将请求转换成JSON格式
            const step1 = Buffer.from(rawBase64, 'base64').toString('utf-8')
            const encryptedJSON = isJSON(step1)
            if (!encryptedJSON.status)
                return structuredReturn(false, 400, 'Decryptor: Failed when processing JSON Parse')

            const rawJSON = encryptedJSON.data as RawJSON

            // 2.解密密钥(RSA)
            const step2 = this.RSADecrypto(rawJSON.encryptedKey)
            if (!step2.status || !step2.data)
                return structuredReturn(false, 400, step2.message || 'Decryptor: Failed when processing RSA decrypt')

            const AESKey = step2.data

            // 2.1 获取必要的AES解密信息
            const iv = rawJSON.iv
            const algorithm = this.getEncryptionAlgorithmByVersion(rawJSON.algorithmVersion as number)

            const encryptedAESData = rawJSON.encryptedData
            const authTag = rawJSON.authTag

            if (!iv || !algorithm || !encryptedAESData || !authTag)
                return structuredReturn(false, 400, 'Decryptor: Missing necessary data')

            // 3.解密明文(AES)
            const AESDecryptOptions: AESDecryptorOption = {
                algorithm: algorithm,
                iv: iv,
                authTag: authTag
            }

            const step3 = this.AESDecryptor(encryptedAESData, AESKey!, AESDecryptOptions)
            if (!step3.status || !step3.data)
                return structuredReturn(false, 400, 'Decryptor: Failed when processing AES decrypt')

            const decryptedBase64Data = step3.data
            const plainBase64Data = Buffer.from(decryptedBase64Data, 'base64').toString('utf-8')
            const decodedJSON = isJSON(Buffer.from(plainBase64Data, 'base64').toString('utf-8'))

            if (!decodedJSON.status) return structuredReturn(false, 400, 'Decryptor: Failed when processing JSON Parse')

            return structuredReturn(true, 200, 'Decryptor: Success', {
                plainBase64: plainBase64Data,
                plainJSON: decodedJSON.data
            })
        } catch (error) {
            logger.error('service/VerifierDecryptor', 'Decryptor error:', error)
            return structuredReturn(false, 500, 'Decryptor: Something went wrong, please try again later.')
        }
    }

    RSADecrypto(encryptedData: string) {
        try {
            const decryptedData = crypto.privateDecrypt(
                {
                    key: this.privateKey,
                    padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
                    oaepHash: 'sha256',
                    oaepLabel: Buffer.alloc(0)
                },
                Buffer.from(encryptedData, 'base64')
            )

            if (!decryptedData) return structuredReturn(false, 400, 'stage-RSADecrypt Missing data')
            return structuredReturn(true, 200, 'RSA decryption success', decryptedData)
        } catch (error) {
            logger.error('service/VerifierDecryptor', 'RSADecrypto error:', error)
            return structuredReturn(false, 500, 'stage-RSADecrypt Error when decrypting data')
        }
    }

    AESDecryptor(rawBase64: string, rawKey: Buffer, options: AESDecryptorOption) {
        try {
            const key = rawKey
            const iv = Buffer.from(options.iv, 'base64')
            const authTag = Buffer.from(options.authTag, 'base64')

            const decipher = createDecipheriv(options.algorithm, key, iv) as crypto.DecipherGCM
            if (options.algorithm.includes('gcm')) {
                decipher.setAuthTag(authTag)
            }

            const encryptedData = Buffer.from(rawBase64, 'base64')

            let decryptedData = decipher.update(encryptedData)
            decryptedData = Buffer.concat([decryptedData, decipher.final()])

            return structuredReturn(true, 200, 'AES decryption success', decryptedData.toString('base64'))
        } catch (error) {
            return structuredReturn(
                false,
                500,
                `Decryptor: AES decryption failed - ${error instanceof Error ? error.message : 'Unknown error'}`
            )
        }
    }

    getEncryptionAlgorithmByVersion(version: number) {
        if (version === 1.0) {
            return 'aes-256-gcm'
        }

        return 'aes-256-gcm'
    }
}

export const verifierDecryptor = new VerifierDecryptor()
