import { ipPrefix, ipSubject, normalizeIp } from '../util/ip.util'

describe('IP Util', () => {
    describe('normalizeIp', () => {
        it('应该正确规范化标准 IPv4 地址', () => {
            const result = normalizeIp('192.168.1.1')
            expect(result).toEqual({ status: true, data: '192.168.1.1' })
        })

        it('应该能去除首尾空白字符', () => {
            const result = normalizeIp('  10.0.0.1 \t\n ')
            expect(result).toEqual({ status: true, data: '10.0.0.1' })
        })

        it('应该剥离 IPv4 地址末尾的端口号', () => {
            const result = normalizeIp('192.168.1.1:8080')
            expect(result).toEqual({ status: true, data: '192.168.1.1' })
        })

        it('应该支持带方括号的 IPv4 及其端口', () => {
            const withBrackets = normalizeIp('[192.168.1.1]')
            expect(withBrackets).toEqual({ status: true, data: '192.168.1.1' })

            const withPort = normalizeIp('[192.168.1.1]:80')
            expect(withPort).toEqual({ status: true, data: '192.168.1.1' })
        })

        it('应该将 IPv6 地址完整展开成 8 组小写十六进制', () => {
            const result = normalizeIp('240e:abcd::1')
            expect(result).toEqual({ status: true, data: '240e:abcd:0:0:0:0:0:1' })

            const full = normalizeIp('240e:0db8:0000:0000:0000:0000:0000:0001')
            expect(full).toEqual({ status: true, data: '240e:db8:0:0:0:0:0:1' })

            // 大写字母应被规范化为小写
            const upper = normalizeIp('240E:ABCD::1')
            expect(upper).toEqual({ status: true, data: '240e:abcd:0:0:0:0:0:1' })
        })

        it('应该正确处理 IPv6 回环与未指定地址', () => {
            const loopback = normalizeIp('::1')
            expect(loopback).toEqual({ status: true, data: '0:0:0:0:0:0:0:1' })

            const unspecified = normalizeIp('::')
            expect(unspecified).toEqual({ status: true, data: '0:0:0:0:0:0:0:0' })
        })

        it('应该剥离 IPv6 的方括号和端口', () => {
            const bracketed = normalizeIp('[240e:abcd:1234:5678::1]')
            expect(bracketed).toEqual({ status: true, data: '240e:abcd:1234:5678:0:0:0:1' })

            const bracketedWithPort = normalizeIp('[240e:abcd:1234:5678::1]:443')
            expect(bracketedWithPort).toEqual({ status: true, data: '240e:abcd:1234:5678:0:0:0:1' })
        })

        it('应该剥离 IPv6 的 zone index 网卡后缀（如 %eth0、%12）', () => {
            const bareZone = normalizeIp('fe80::1%eth0')
            expect(bareZone).toEqual({ status: true, data: 'fe80:0:0:0:0:0:0:1' })

            const bracketedZone = normalizeIp('[fe80::1%eth0]:443')
            expect(bracketedZone).toEqual({ status: true, data: 'fe80:0:0:0:0:0:0:1' })
        })

        it('应该解包 IPv4-mapped IPv6 地址（::ffff:a.b.c.d -> a.b.c.d）', () => {
            const mapped = normalizeIp('::ffff:192.168.1.1')
            expect(mapped).toEqual({ status: true, data: '192.168.1.1' })

            const mappedWithPort = normalizeIp('[::ffff:192.168.1.1]:8080')
            expect(mappedWithPort).toEqual({ status: true, data: '192.168.1.1' })
        })

        it('对非法 IP 格式应该返回 status: false', () => {
            expect(normalizeIp('')).toEqual({ status: false })
            expect(normalizeIp('   ')).toEqual({ status: false })
            expect(normalizeIp('not-an-ip')).toEqual({ status: false })
            expect(normalizeIp('256.256.256.256')).toEqual({ status: false })
            expect(normalizeIp('1.2.3.4.5')).toEqual({ status: false })
            expect(normalizeIp('2001:xyz::1')).toEqual({ status: false })
            expect(normalizeIp('192.168.1.1/24')).toEqual({ status: false })
            // @ts-expect-error 测试非字符串入参
            expect(normalizeIp(null)).toEqual({ status: false })
            // @ts-expect-error 测试非字符串入参
            expect(normalizeIp(undefined)).toEqual({ status: false })
            // @ts-expect-error 测试非字符串入参
            expect(normalizeIp(12345)).toEqual({ status: false })
        })
    })

    describe('ipPrefix', () => {
        it('应该正确切分 IPv4 网段', () => {
            const prefix24 = ipPrefix('192.168.1.130', 24)
            expect(prefix24).toEqual({ status: true, data: '192.168.1.0/24' })

            const prefix16 = ipPrefix('10.20.30.40', 16)
            expect(prefix16).toEqual({ status: true, data: '10.20.0.0/16' })

            const prefix32 = ipPrefix('192.168.1.130', 32)
            expect(prefix32).toEqual({ status: true, data: '192.168.1.130/32' })

            const prefix0 = ipPrefix('192.168.1.130', 0)
            expect(prefix0).toEqual({ status: true, data: '0.0.0.0/0' })
        })

        it('切分 IPv4 时应该支持带端口的输入', () => {
            const result = ipPrefix('192.168.1.130:8080', 24)
            expect(result).toEqual({ status: true, data: '192.168.1.0/24' })
        })

        it('应该正确切分 IPv6 网段', () => {
            const prefix64 = ipPrefix('240e:abcd:1234:5678:1111:2222:3333:4444', 64)
            expect(prefix64).toEqual({ status: true, data: '240e:abcd:1234:5678:0:0:0:0/64' })

            const prefix48 = ipPrefix('240e:abcd:1234:5678:1111:2222:3333:4444', 48)
            expect(prefix48).toEqual({ status: true, data: '240e:abcd:1234:0:0:0:0:0/48' })

            const prefix128 = ipPrefix('240e:abcd:1234:5678:1111:2222:3333:4444', 128)
            expect(prefix128).toEqual({ status: true, data: '240e:abcd:1234:5678:1111:2222:3333:4444/128' })
        })

        it('切分 IPv6 时应该支持方括号和端口', () => {
            const result = ipPrefix('[240e:abcd:1234:5678::1]:443', 64)
            expect(result).toEqual({ status: true, data: '240e:abcd:1234:5678:0:0:0:0/64' })
        })

        it('IPv4-mapped IPv6 应按 IPv4 规则处理', () => {
            const result = ipPrefix('::ffff:192.168.1.130', 24)
            expect(result).toEqual({ status: true, data: '192.168.1.0/24' })

            // 超过 IPv4 上限 (32) 的前缀长度应返回失败
            const invalidPrefix = ipPrefix('::ffff:192.168.1.130', 64)
            expect(invalidPrefix).toEqual({ status: false })
        })

        it('前缀长度不合法时应返回 status: false', () => {
            expect(ipPrefix('192.168.1.1', -1)).toEqual({ status: false })
            expect(ipPrefix('192.168.1.1', 33)).toEqual({ status: false })
            expect(ipPrefix('192.168.1.1', 24.5)).toEqual({ status: false })

            expect(ipPrefix('240e::1', -1)).toEqual({ status: false })
            expect(ipPrefix('240e::1', 129)).toEqual({ status: false })
            expect(ipPrefix('240e::1', 64.5)).toEqual({ status: false })

            // @ts-expect-error 非整数入参
            expect(ipPrefix('240e::1', '64')).toEqual({ status: false })
            // 非法 IP 入参
            expect(ipPrefix('invalid-ip', 24)).toEqual({ status: false })
        })
    })

    describe('ipSubject', () => {
        describe('IPv4 归并规则', () => {
            it('默认满长度 (32) 时应直接返回单地址，不带 /32 后缀', () => {
                const result = ipSubject('192.168.1.1')
                expect(result).toEqual({ status: true, subject: '192.168.1.1' })
            })

            it('支持带端口的 IPv4 地址', () => {
                const result = ipSubject('192.168.1.1:8080')
                expect(result).toEqual({ status: true, subject: '192.168.1.1' })
            })

            it('自定义 v4 前缀长度时应切网段', () => {
                const result = ipSubject('192.168.1.130', { v4: 24 })
                expect(result).toEqual({ status: true, subject: '192.168.1.0/24' })
            })

            it('IPv4-mapped IPv6 应按 IPv4 默认返回单地址', () => {
                const result = ipSubject('::ffff:192.168.1.1')
                expect(result).toEqual({ status: true, subject: '192.168.1.1' })
            })
        })

        describe('IPv6 全球单播 (Global Unicast) 归并规则', () => {
            it('默认按 /64 网段归并全球单播地址', () => {
                const result = ipSubject('240e:abcd:1234:5678:1111:2222:3333:4444')
                expect(result).toEqual({ status: true, subject: '240e:abcd:1234:5678:0:0:0:0/64' })
            })

            it('同一 /64 子网下的不同客户端 IP 应归并为相同的 subject', () => {
                const clientA = ipSubject('240e:abcd:1234:5678:aaaa:bbbb:cccc:dddd')
                const clientB = ipSubject('240e:abcd:1234:5678:1111:2222:3333:4444')
                const clientC = ipSubject('[240e:abcd:1234:5678::1]:443')

                expect(clientA.subject).toBe('240e:abcd:1234:5678:0:0:0:0/64')
                expect(clientB.subject).toBe(clientA.subject)
                expect(clientC.subject).toBe(clientA.subject)
            })

            it('不同 /64 子网的客户端应产生不同的 subject', () => {
                const subnet1 = ipSubject('240e:abcd:1234:5678::1')
                const subnet2 = ipSubject('240e:abcd:1234:5679::1')
                expect(subnet1.subject).not.toBe(subnet2.subject)
            })

            it('支持自定义 v6 前缀长度（如 /48）', () => {
                const result = ipSubject('240e:abcd:1234:5678::1', { v6: 48 })
                expect(result).toEqual({ status: true, subject: '240e:abcd:1234:0:0:0:0:0/48' })
            })

            it('当 v6 前缀长度设为满长度 (128) 时应返回单地址，不带 /128 后缀', () => {
                const result = ipSubject('240e:abcd:1234:5678::1', { v6: 128 })
                expect(result).toEqual({ status: true, subject: '240e:abcd:1234:5678:0:0:0:1' })
            })
        })

        describe('IPv6 特殊与非全球单播地址保护（保持单地址）', () => {
            it('本地回环 ::1 应保持单地址，不参与 /64 归并', () => {
                const result = ipSubject('::1')
                expect(result).toEqual({ status: true, subject: '0:0:0:0:0:0:0:1' })
            })

            it('链路本地 fe80::/10 应保持单地址', () => {
                const result = ipSubject('fe80::1')
                expect(result).toEqual({ status: true, subject: 'fe80:0:0:0:0:0:0:1' })
            })

            it('唯一本地地址 fc00::/7 (ULA) 应保持单地址', () => {
                const result = ipSubject('fd00::1')
                expect(result).toEqual({ status: true, subject: 'fd00:0:0:0:0:0:0:1' })
            })

            it('保留网段 (如文档网段 2001:db8::/32) 应保持单地址', () => {
                const result = ipSubject('2001:db8::1')
                expect(result).toEqual({ status: true, subject: '2001:db8:0:0:0:0:0:1' })
            })
        })

        describe('幂等性 (Idempotency)', () => {
            it('传入已带 CIDR 前缀的 subject 字符串，重复调用结果应完全一致', () => {
                const first = ipSubject('240e:abcd:1234:5678:1111:2222:3333:4444')
                expect(first.status).toBe(true)

                const second = ipSubject(first.subject!)
                expect(second.status).toBe(true)
                expect(second.subject).toBe(first.subject)
            })

            it('对 IPv4 重复调用应保持幂等', () => {
                const first = ipSubject('192.168.1.1', { v4: 24 })
                const second = ipSubject(first.subject!, { v4: 24 })
                expect(second.subject).toBe(first.subject)
            })
        })

        describe('非法入参防御', () => {
            it('空串与非字符串应返回 status: false', () => {
                expect(ipSubject('')).toEqual({ status: false })
                // @ts-expect-error 非字符串入参
                expect(ipSubject(null)).toEqual({ status: false })
                // @ts-expect-error 非字符串入参
                expect(ipSubject(undefined)).toEqual({ status: false })
                // @ts-expect-error 非字符串入参
                expect(ipSubject(123)).toEqual({ status: false })
            })

            it('非法 IP 格式应返回 status: false', () => {
                expect(ipSubject('invalid-ip')).toEqual({ status: false })
                expect(ipSubject('300.300.300.300')).toEqual({ status: false })
            })

            it('非法前缀配置应返回 status: false', () => {
                expect(ipSubject('192.168.1.1', { v4: -1 })).toEqual({ status: false })
                expect(ipSubject('192.168.1.1', { v4: 33 })).toEqual({ status: false })
                expect(ipSubject('240e::1', { v6: -1 })).toEqual({ status: false })
                expect(ipSubject('240e::1', { v6: 129 })).toEqual({ status: false })
            })
        })
    })
})
