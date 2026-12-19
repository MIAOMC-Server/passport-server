import dotenv from 'dotenv'
import fs from 'fs'
import path from 'path'

dotenv.config()

const projectRoot = path.resolve(process.cwd())

export const appConfig = (
    configName: string,
    configType?: 'string' | 'number' | 'boolean',
    defaultValue?: string | number | boolean
) => {
    configName = `APP_${configName}`

    if (!process.env[configName]) {
        console.warn(
            '\x1b[33m' +
                `[${new Date().toLocaleString()}] [WARN] [util/getConfig] ${configName} is not set using default value: ${defaultValue}`
        )
        process.env[configName] = String(defaultValue)
    }

    switch (configType) {
        case 'string':
            return process.env[configName] as string
        case 'number': {
            const numValue = Number(process.env[configName])

            if (isNaN(numValue)) {
                console.error(
                    '\x1b[31m' +
                        `[${new Date().toLocaleString()}] [ERROR] [util/getConfig] Invalid number for config ${configName}: ${process.env[configName]}`
                )
                return process.exit(1)
            }

            return numValue as number
        }
        case 'boolean': {
            let bool: boolean = false

            const configValue = process.env[configName]?.toLowerCase()

            if (configValue === 'true' || configValue === '1' || configValue === 'yes') {
                bool = true
            }

            return bool
        }
        default:
            return process.env[configName]
    }
}

type ConfigValue = string | number | boolean
type ConfigType = 'string' | 'number' | 'boolean'
type ConfigDefinition = ConfigType | [ConfigType, ConfigValue]

export const appConfigs = (configMap: Record<string, ConfigDefinition>) => {
    const result: Record<string, ConfigValue | undefined> = {}

    for (const [name, definition] of Object.entries(configMap)) {
        if (Array.isArray(definition)) {
            result[name] = appConfig(name, definition[0], definition[1])
        } else {
            result[name] = appConfig(name, definition)
        }
    }
    return result
}

export const getPrivateKey = () => {
    const privateKeyPath = path.join(projectRoot, 'keys/private.key')
    if (!fs.existsSync(privateKeyPath)) {
        console.error(
            '\x1b[35m' +
                `[${new Date().toLocaleString()}] [CRITICAL] [util/getConfig] Private key file does not exist at: ${privateKeyPath}`
        )
        process.exit(1)
    }
    const privateKey = fs.readFileSync(privateKeyPath, 'utf-8')
    return privateKey.trim()
}

export const VerifierPrivateKey = getPrivateKey()

export const verifyCriticalConfigs = () => {
    const criticalConfigs = [
        'APP_PORT',
        'APP_SECRET',
        'APP_ARGON2_MEMORY_COST',
        'APP_ARGON2_TIME_COST',
        'APP_ARGON2_PARALLELISM',
        'APP_DATABASE_URL',
        'APP_CACHE_TYPE',
        'APP_REDIS_HOST',
        'APP_REDIS_PORT',
        'APP_REDIS_DB',
        'APP_VERIFIER_SALT',
        'APP_CORS_ORIGIN'
    ]

    for (const config of criticalConfigs) {
        if (!process.env[config]) {
            console.error(
                '\x1b[35m' +
                    `[${new Date().toLocaleString()}] [CRITICAL] [util/getConfig] Critical config ${config} is not set`
            )
            console.error(
                '\x1b[35m' +
                    `[${new Date().toLocaleString()}] [严重] [util/getConfig] 关键变量 ${config} 未配置，请在 .env 中配置`
            )
            process.exit(1)
        }
    }
}
