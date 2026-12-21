import { logger } from '@util/logger.util'

describe('logger.util Error allowlist & redaction', () => {
    afterEach(() => {
        jest.restoreAllMocks()
    })

    it('serializes only allowlisted Error fields and never leaks Authorization or Cookie', () => {
        const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {})

        const err = Object.assign(new Error('Upstream HTTP 500'), {
            code: 'ERR_BAD_RESPONSE',
            config: {
                headers: {
                    Authorization: 'Bearer SECRET_TOKEN',
                    Cookie: 'passport-session=COOKIE_SECRET'
                }
            },
            request: { path: '/secret', rawHeaders: ['Authorization', 'Bearer RAW_SECRET'] },
            response: { data: { token: 'RESP_SECRET' } }
        })

        logger.error('test/http', 'Request failed', err)

        expect(logSpy).toHaveBeenCalledTimes(1)
        const output = String(logSpy.mock.calls[0][0])
        expect(output).toContain('Upstream HTTP 500')
        expect(output).toContain('ERR_BAD_RESPONSE')
        expect(output).not.toContain('SECRET_TOKEN')
        expect(output).not.toContain('COOKIE_SECRET')
        expect(output).not.toContain('RAW_SECRET')
        expect(output).not.toContain('RESP_SECRET')
        expect(output).not.toContain('"config"')
        expect(output).not.toContain('"request"')
        expect(output).not.toContain('"response"')
    })

    it('allowlists nested Error.cause, omits non-Error object causes, and handles circular causes', () => {
        const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {})

        const innerErr = Object.assign(new Error('Root cause'), {
            code: 'ECONNRESET',
            headers: { Authorization: 'Bearer INNER_SECRET' }
        })
        const outerErr = new Error('Outer error', { cause: innerErr })
        logger.error('test/nested', 'Nested failure', { error: outerErr })

        const nestedOutput = String(logSpy.mock.calls[0][0])
        expect(nestedOutput).toContain('Outer error')
        expect(nestedOutput).toContain('Root cause')
        expect(nestedOutput).toContain('ECONNRESET')
        expect(nestedOutput).not.toContain('INNER_SECRET')

        const nonErrCause = new Error('Bad cause', {
            cause: { Authorization: 'Bearer CAUSE_OBJ_SECRET' }
        })
        logger.error('test/obj-cause', 'Object cause failure', nonErrCause)
        const objCauseOutput = String(logSpy.mock.calls[1][0])
        expect(objCauseOutput).toContain('[Non-Error cause omitted]')
        expect(objCauseOutput).not.toContain('CAUSE_OBJ_SECRET')

        const circularErr = new Error('Circular') as Error & { cause?: unknown }
        circularErr.cause = circularErr
        expect(() => logger.error('test/circular', 'Circular failure', circularErr)).not.toThrow()
        const circularOutput = String(logSpy.mock.calls[2][0])
        expect(circularOutput).toContain('[Circular]')
    })

    it('redacts Authorization and Cookie keys on plain objects', () => {
        const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {})

        logger.error('test/plain', 'Header dump', {
            Authorization: 'Bearer PLAIN_SECRET',
            authorization: 'Bearer LOWER_SECRET',
            Cookie: 'sid=PLAIN_COOKIE',
            cookie: 'sid=LOWER_COOKIE',
            'set-cookie': 'sid=NEW_COOKIE',
            safeField: 'visible'
        })

        const output = String(logSpy.mock.calls[0][0])
        expect(output).toContain('visible')
        expect(output).not.toContain('PLAIN_SECRET')
        expect(output).not.toContain('LOWER_SECRET')
        expect(output).not.toContain('PLAIN_COOKIE')
        expect(output).not.toContain('LOWER_COOKIE')
        expect(output).not.toContain('NEW_COOKIE')
    })
})
