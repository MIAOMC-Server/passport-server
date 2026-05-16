import { isJSON, omitDeepKeys } from '@util/common.util'
import { appConfig } from '@util/getConfig.util'

type ArgType = string | object | JSON | boolean | number | null | undefined | unknown

class Loggers {
    private appLogLevel: number
    private appDebug: boolean
    private static levels = { CRITICAL: 1000, ERROR: 900, WARN: 800, INFO: 100, DEBUG: 0 }
    private static logColors = {
        CRITICAL: '\x1b[35m',
        ERROR: '\x1b[31m',
        WARN: '\x1b[33m',
        INFO: '\x1b[32m',
        DEBUG: '\x1b[34m'
    }

    constructor() {
        this.appDebug = (appConfig('DEBUG', 'boolean', false) as boolean) || false
        const checkLogLevel = () => {
            const level = appConfig('LOG_LEVEL', 'string', 'INFO') as string
            if (this.appDebug === true) {
                return 0
            }
            if (!level || !(level.toUpperCase() in Loggers.levels)) {
                this.log('WARN', 'Logger', `Invalid LOG_LEVEL "${level}", defaulting to "INFO"`)
                return 100
            }
            return this.getLogLevel(level.toUpperCase())
        }

        this.appLogLevel = checkLogLevel()
    }

    getLogLevel(level: string) {
        if (this.appDebug === true) {
            return 0
        }
        if (!(level in Loggers.levels)) {
            this.log('WARN', 'Logger', `Invalid log level "${level}", defaulting to "INFO"`)
            return 100
        }
        return Loggers.levels[level as keyof typeof Loggers.levels]
    }

    typeConvertor(arg: ArgType): string {
        // 处理 null 和 undefined
        if (arg === null || arg === undefined) {
            return String(arg)
        }

        const argType = typeof arg as string

        // 如果为数字或布尔值，直接转换为字符串
        if (argType === 'number' || argType === 'boolean') {
            return String(arg)
        }

        // 如果为对象，直接 JSON.stringify
        if (argType === 'object') {
            try {
                return JSON.stringify(arg)
            } catch {
                return String(arg)
            }
        }

        // 如果为字符串，尝试解析为 JSON 格式化
        if (argType === 'string') {
            const isJSONResult = isJSON(arg as string)
            return isJSONResult.status ? JSON.stringify(isJSONResult.data) : (arg as string)
        }

        // 其他类型，直接转换为字符串
        return String(arg)
    }

    dataFilter(data: object) {
        const sensitiveFields = [
            'password',
            'token',
            'OTP',
            'secret',
            'passwd',
            'sessionToken',
            'sessionData',
            'session',
            'accessToken',
            'refreshToken',
            'bindToken',
            'email',
            'username',
            'introspectToken',
            'introspect',
            'introspectTokenData',
            'sToken'
        ]
        return omitDeepKeys(data, sensitiveFields)
    }

    log(level: string, domain: string, message: string, args?: ArgType) {
        const filteredArgs = args && typeof args === 'object' ? this.dataFilter(args as object) : args
        const arg = filteredArgs ? this.typeConvertor(filteredArgs) : ''

        const logLevel = this.getLogLevel(level)
        if (logLevel < this.appLogLevel) {
            return
        }
        const timestamp = new Date().toISOString()
        const domainStr = this.appDebug ? ` [${domain}] ` : ' '
        const formattedMessage = `[${timestamp}] [${level}]${domainStr}${message} ${arg ? `${arg}` : ''}`
        const color = Loggers.logColors[level as keyof typeof Loggers.logColors] || '\x1b[0m'
        console.log(color + formattedMessage + '\x1b[0m')
    }

    debug(domain: string, message: string, args?: ArgType) {
        this.log('DEBUG', domain, message, args)
    }

    info(domain: string, message: string, args?: ArgType) {
        this.log('INFO', domain, message, args)
    }

    warn(domain: string, message: string, args?: ArgType) {
        this.log('WARN', domain, message, args)
    }

    error(domain: string, message: string, args?: ArgType) {
        this.log('ERROR', domain, message, args)
    }

    critical(domain: string, message: string, args?: ArgType) {
        this.log('CRITICAL', domain, message, args)
    }
}

export const logger = new Loggers()
