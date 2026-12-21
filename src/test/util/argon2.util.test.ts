import crypto from 'node:crypto'

import {
    ARGON2_LIMITS,
    createConcurrencyLimiter,
    parseArgon2Phc,
    useArgon2,
    validateArgon2Runtime
} from '@util/argon2.util'

jest.mock('@util/getConfig.util', () => ({
    appConfig: jest.fn((name: string, _type?: string, defaultValue?: number) => {
        if (name === 'ARGON2_MEMORY_COST') return 1024
        if (name === 'ARGON2_TIME_COST') return 1
        if (name === 'ARGON2_PARALLELISM') return 1
        if (name === 'ARGON2_MAX_CONCURRENCY') return 4
        return defaultValue
    })
}))

const toBase64NoPad = (buf: Buffer) => buf.toString('base64').replace(/=+$/, '')

const buildPhc = (parts: string[]) => ['', ...parts].join('$')

describe('argon2.util', () => {
    const validSalt = toBase64NoPad(Buffer.alloc(16, 1))
    const validTag = toBase64NoPad(Buffer.alloc(32, 2))
    const testPassword = 'Strong@123' // ggignore
    const wrongPassword = 'Wrong@123' // ggignore
    const dummyInputPassword = 'AnyInput@123' // ggignore

    describe('hash, compare, and dummyCompare', () => {
        it('hashes and verifies a password round-trip', async () => {
            const instance = useArgon2({ memoryCost: 1024, timeCost: 1, parallelism: 1 })
            const encoded = await instance.hash(testPassword)

            expect(encoded.startsWith('$argon2id$v=19$m=1024,t=1,p=1$')).toBe(true)
            expect(instance.isValidHash(encoded)).toBe(true)
            await expect(instance.compare(testPassword, encoded)).resolves.toBe(true)
            await expect(instance.compare(wrongPassword, encoded)).resolves.toBe(false)
        })

        it('verifies legacy argon2i PHC hash and flags needsRehash', async () => {
            const salt = crypto.randomBytes(16)
            const derived = crypto.argon2Sync('argon2i', {
                message: testPassword,
                nonce: salt,
                memory: 1024,
                passes: 1,
                parallelism: 1,
                tagLength: 32
            })
            const argon2iHash = buildPhc([
                'argon2i',
                'v=19',
                'm=1024,t=1,p=1',
                toBase64NoPad(salt),
                toBase64NoPad(derived)
            ])

            const instance = useArgon2({ memoryCost: 1024, timeCost: 1, parallelism: 1 })
            expect(instance.isValidHash(argon2iHash)).toBe(true)
            await expect(instance.compare(testPassword, argon2iHash)).resolves.toBe(true)
            expect(instance.needsRehash(argon2iHash)).toBe(true)
        })

        it('always returns false from dummyCompare', async () => {
            const instance = useArgon2({ memoryCost: 1024, timeCost: 1, parallelism: 1 })
            await expect(instance.dummyCompare(dummyInputPassword)).resolves.toBe(false)
        })
    })

    describe('parseArgon2Phc & isValidHash', () => {
        it('parses valid PHC strings with and without v=19', () => {
            const withVersion = buildPhc(['argon2id', 'v=19', 'm=1024,t=2,p=1', validSalt, validTag])
            const withoutVersion = buildPhc(['argon2id', 'm=1024,t=2,p=1', validSalt, validTag])

            expect(parseArgon2Phc(withVersion)).toMatchObject({
                algorithm: 'argon2id',
                memory: 1024,
                passes: 2,
                parallelism: 1
            })
            expect(parseArgon2Phc(withoutVersion)).toMatchObject({
                algorithm: 'argon2id',
                memory: 1024,
                passes: 2,
                parallelism: 1
            })
        })

        it.each([
            ['empty string', ''],
            ['missing leading dollar', 'argon2id$v=19$m=1024,t=1,p=1$' + validSalt + '$' + validTag],
            ['unsupported version v=16', buildPhc(['argon2id', 'v=16', 'm=1024,t=1,p=1', validSalt, validTag])],
            ['unknown algorithm', buildPhc(['argon2x', 'v=19', 'm=1024,t=1,p=1', validSalt, validTag])],
            ['duplicate parameter keys', buildPhc(['argon2id', 'v=19', 'm=1024,m=1024,p=1', validSalt, validTag])],
            ['unknown parameter key', buildPhc(['argon2id', 'v=19', 'm=1024,t=1,x=1', validSalt, validTag])],
            ['extra equals in parameter', buildPhc(['argon2id', 'v=19', 'm=1024=1,t=1,p=1', validSalt, validTag])],
            ['hex parameter value', buildPhc(['argon2id', 'v=19', 'm=0x400,t=1,p=1', validSalt, validTag])],
            ['scientific notation value', buildPhc(['argon2id', 'v=19', 'm=1e4,t=1,p=1', validSalt, validTag])],
            [
                'memory exceeding upper limit',
                buildPhc(['argon2id', 'v=19', `m=${ARGON2_LIMITS.maxMemoryCost + 1},t=1,p=1`, validSalt, validTag])
            ],
            [
                'passes exceeding upper limit',
                buildPhc(['argon2id', 'v=19', `m=1024,t=${ARGON2_LIMITS.maxTimeCost + 1},p=1`, validSalt, validTag])
            ],
            [
                'parallelism exceeding upper limit',
                buildPhc(['argon2id', 'v=19', `m=1024,t=1,p=${ARGON2_LIMITS.maxParallelism + 1}`, validSalt, validTag])
            ],
            ['memory below 8*p minimum', buildPhc(['argon2id', 'v=19', 'm=15,t=1,p=2', validSalt, validTag])],
            [
                'invalid base64 characters in salt',
                buildPhc(['argon2id', 'v=19', 'm=1024,t=1,p=1', 'bad!salt!!', validTag])
            ],
            [
                'padded base64 in hash',
                buildPhc(['argon2id', 'v=19', 'm=1024,t=1,p=1', validSalt, Buffer.alloc(32, 2).toString('base64')])
            ],
            [
                'salt too short (< 8 bytes)',
                buildPhc(['argon2id', 'v=19', 'm=1024,t=1,p=1', toBase64NoPad(Buffer.alloc(7, 1)), validTag])
            ],
            [
                'salt too long (> 64 bytes)',
                buildPhc(['argon2id', 'v=19', 'm=1024,t=1,p=1', toBase64NoPad(Buffer.alloc(65, 1)), validTag])
            ],
            [
                'hash too short (< 16 bytes)',
                buildPhc(['argon2id', 'v=19', 'm=1024,t=1,p=1', validSalt, toBase64NoPad(Buffer.alloc(15, 2))])
            ],
            [
                'hash too long (> 128 bytes)',
                buildPhc(['argon2id', 'v=19', 'm=1024,t=1,p=1', validSalt, toBase64NoPad(Buffer.alloc(129, 2))])
            ]
        ])('rejects malformed PHC: %s', (_label, candidate) => {
            expect(parseArgon2Phc(candidate)).toBeNull()
        })
    })

    describe('resolveHashOptions bounds & validateArgon2Runtime', () => {
        it('rejects options exceeding upper limits consistent with parseArgon2Phc', async () => {
            const instance = useArgon2()

            await expect(instance.hash(testPassword, { memoryCost: ARGON2_LIMITS.maxMemoryCost + 1 })).rejects.toThrow(
                /memoryCost/
            )
            await expect(instance.hash(testPassword, { timeCost: ARGON2_LIMITS.maxTimeCost + 1 })).rejects.toThrow(
                /timeCost/
            )
            await expect(
                instance.hash(testPassword, { parallelism: ARGON2_LIMITS.maxParallelism + 1 })
            ).rejects.toThrow(/parallelism/)
            await expect(instance.hash(testPassword, { saltLength: ARGON2_LIMITS.maxSaltLength + 1 })).rejects.toThrow(
                /saltLength/
            )
            await expect(instance.hash(testPassword, { hashLength: ARGON2_LIMITS.minHashLength - 1 })).rejects.toThrow(
                /hashLength/
            )
        })

        it('validates runtime and options eagerly via validateArgon2Runtime', () => {
            expect(() => validateArgon2Runtime()).not.toThrow()
            expect(() => validateArgon2Runtime({ memoryCost: ARGON2_LIMITS.maxMemoryCost + 1 })).toThrow(/memoryCost/)
            expect(() => validateArgon2Runtime({ maxConcurrency: 0 })).toThrow(/maxConcurrency/)
        })

        it('rejects Bun runtimes older than 1.5.0 and accepts Bun >= 1.5.0', () => {
            const originalDescriptor = Object.getOwnPropertyDescriptor(process.versions, 'bun')
            try {
                Object.defineProperty(process.versions, 'bun', {
                    value: '1.4.0',
                    configurable: true,
                    enumerable: true,
                    writable: true
                })
                expect(() => validateArgon2Runtime()).toThrow(/Bun.*1\.4\.0.*1\.5\.0/)

                Object.defineProperty(process.versions, 'bun', {
                    value: '1.5.0',
                    configurable: true,
                    enumerable: true,
                    writable: true
                })
                expect(() => validateArgon2Runtime()).not.toThrow()
            } finally {
                if (originalDescriptor) {
                    Object.defineProperty(process.versions, 'bun', originalDescriptor)
                } else {
                    Reflect.deleteProperty(process.versions, 'bun')
                }
            }
        })

        it('rejects when crypto.argon2Sync self-test probe throws', () => {
            const stubError = Object.assign(new Error('Argon2 is not supported'), {
                code: 'ERR_CRYPTO_ARGON2_NOT_SUPPORTED'
            })
            const spy = jest.spyOn(crypto, 'argon2Sync').mockImplementationOnce(() => {
                throw stubError
            })
            try {
                expect(() => validateArgon2Runtime()).toThrow(/self-test.*Argon2 is not supported/)
            } finally {
                spy.mockRestore()
            }
        })
    })

    describe('needsRehash', () => {
        it('returns false when hash matches current parameters and true when parameters drift', async () => {
            const instance = useArgon2({ memoryCost: 1024, timeCost: 1, parallelism: 1 })
            const encoded = await instance.hash(testPassword)

            expect(instance.needsRehash(encoded)).toBe(false)
            expect(instance.needsRehash(encoded, { memoryCost: 2048 })).toBe(true)
            expect(instance.needsRehash(encoded, { timeCost: 2 })).toBe(true)
            expect(instance.needsRehash(encoded, { parallelism: 2 })).toBe(true)
            expect(instance.needsRehash('invalid-hash')).toBe(false)
        })
    })

    describe('createConcurrencyLimiter', () => {
        it('caps active tasks, rejects queue overflow, and releases slots on error', async () => {
            const limiter = createConcurrencyLimiter(
                () => 2,
                () => 1,
                'Argon2 concurrency queue is full'
            )

            let active = 0
            let peak = 0
            const releases: Array<() => void> = []

            const makeTask = (shouldFail = false) =>
                limiter.run(async () => {
                    active++
                    peak = Math.max(peak, active)
                    await new Promise<void>((resolve) => {
                        releases.push(resolve)
                    })
                    active--
                    if (shouldFail) throw new Error('task failed')
                    return 'ok'
                })

            const t1 = makeTask(true)
            const t2 = makeTask(false)
            const t3 = makeTask(false)
            const t4 = makeTask(false)

            await expect(t4).rejects.toThrow('Argon2 concurrency queue is full')
            expect(active).toBe(2)

            releases.shift()?.()
            await expect(t1).rejects.toThrow('task failed')

            // 等待排队中的 t3 拿到 t1 释放的槽位
            await Promise.resolve()
            await Promise.resolve()
            expect(active).toBe(2)
            expect(peak).toBe(2)

            while (releases.length > 0) {
                releases.shift()?.()
            }

            await expect(t2).resolves.toBe('ok')
            await expect(t3).resolves.toBe('ok')
            expect(active).toBe(0)

            // 异常释放后后续任务依然能正常获取槽位
            const followUp = await limiter.run(async () => 'recovered')
            expect(followUp).toBe('recovered')
        })
    })
})
