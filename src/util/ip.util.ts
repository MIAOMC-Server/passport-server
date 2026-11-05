import ipaddr from 'ipaddr.js'

/**
 * 去掉 IP 字符串上的「装饰」：首尾空白、IPv6 方括号、端口号
 *
 * 兼容 `::1`、`[::1]`、`[::1]:443`、`1.2.3.4:8080`、`fe80::1%eth0` 等格式
 * （Node 的 `socket.remoteAddress` 不带端口，但 `Host` / `X-Forwarded-For` 可能带）
 *
 * @param raw 原始 IP 字符串
 * @returns 去装饰后的 IP 字符串
 */
const stripIpDecorations = (raw: string): string => {
    if (!raw || typeof raw !== 'string') return ''
    let value = raw.trim()

    // [IPv6] 或 [IPv6]:port
    const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(value)
    if (bracketed) {
        value = bracketed[1]
    } else {
        // IPv4:port（纯 IPv6 冒号不止一个，不会被这里误伤）
        const withPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(value)
        if (withPort) value = withPort[1]
    }

    return value.split('%')[0]
}

/**
 * 校验并规范化 IP 字符串，输出可作为缓存 / 限流 key 的确定性形式
 *
 * 处理流程：去方括号与端口 → `isValid` 校验 → `process()` 解包 IPv4-mapped IPv6
 * （`::ffff:a.b.c.d` → `a.b.c.d`）→ `toNormalizedString()` 统一格式
 * （IPv6 展开成完整的 8 组，避免 `::1` 与 `0:0:0:0:0:0:0:1` 被当成两个 key）
 *
 * @param ipAddress 原始 IP 字符串
 * @returns { status: boolean, data?: string } 成功时 data 为规范化后的 IP
 */
export const normalizeIp = (ipAddress: string): { status: boolean; data?: string } => {
    const stripped = stripIpDecorations(ipAddress)
    if (!stripped || !ipaddr.isValid(stripped)) return { status: false }

    const ip = ipaddr.process(stripped)
    return { status: true, data: ip.toNormalizedString() }
}

/**
 * 按指定前缀长度切出 IP 所在的网段，返回 CIDR 形式（如 `2001:db8:abcd:1234:0:0:0:0/64`）
 *
 * 同样先解包 IPv4-mapped IPv6（`::ffff:1.2.3.4` 按 IPv4 处理，此时前缀上限是 32），
 * 因此 `::ffff:192.168.1.130` + `/24` 会得到 `192.168.1.0/24`；
 * 而 `::ffff:192.168.1.130` + `/64` 会因超出 IPv4 前缀范围返回失败。
 *
 * @param ipAddress 原始 IP 字符串（支持 `[::1]:443`、`1.2.3.4:8080` 等形式）
 * @param prefixLength 前缀长度，IPv4 为 0-32，IPv6 为 0-128
 * @returns { status: boolean, data?: string } 成功时 data 为 `网段地址/前缀长度`
 */
export const ipPrefix = (ipAddress: string, prefixLength: number): { status: boolean; data?: string } => {
    const stripped = stripIpDecorations(ipAddress)
    if (!stripped || !ipaddr.isValid(stripped)) return { status: false }

    const ip = ipaddr.process(stripped)
    const maxPrefixLength = ip.kind() === 'ipv4' ? 32 : 128
    if (!Number.isInteger(prefixLength) || prefixLength < 0 || prefixLength > maxPrefixLength) return { status: false }

    try {
        const cidr = `${ip.toString()}/${prefixLength}`
        const network =
            ip.kind() === 'ipv4' ? ipaddr.IPv4.networkAddressFromCIDR(cidr) : ipaddr.IPv6.networkAddressFromCIDR(cidr)
        return { status: true, data: `${network.toNormalizedString()}/${prefixLength}` }
    } catch {
        return { status: false }
    }
}

/**
 * 把 IP 归并成「身份主体（subject）」，用作缓存 / 限流 / 风控的统一维度
 *
 * 归并规则：
 * - IPv4：按 `lengthConfig.v4` 切网段（默认 32，即地址本身）
 * - IPv6：**只有 global unicast** 按 `lengthConfig.v6` 切网段（默认 64）；
 *   `loopback` / `linkLocal` / `uniqueLocal` / `reserved` / `6to4` / NAT64 等保持单地址，
 *   避免把不相关的地址硬凑到同一个前缀里
 * - IPv4-mapped IPv6（`::ffff:a.b.c.d`）会先被 `normalizeIp` 解包，按 IPv4 处理
 *
 * 当前缀长度等于该地址族满长度（IPv4 32 / IPv6 128）时返回不带前缀的地址，
 * 否则返回 `网段地址/前缀长度`。传入已带 `/前缀` 的字符串时，前缀部分会被忽略并重新计算，
 * 因此对合法的 subject 重复调用是幂等的。
 *
 * @param ipAddress 原始 IP 字符串（支持 `[::1]:443`、`1.2.3.4:8080` 等形式）
 * @param lengthConfig 参与归并的地址族对应的前缀长度
 * @returns { status: boolean, subject?: string } 成功时 subject 为归并后的主体标识
 */
export const ipSubject = (
    ipAddress: string,
    lengthConfig?: { v4?: number; v6?: number }
): { status: boolean; subject?: string } => {
    if (!ipAddress || typeof ipAddress !== 'string') return { status: false }

    // 允许传入 `地址/前缀` 形式：只取地址部分，前缀按 lengthConfig 重新计算
    const normalizedResult = normalizeIp(ipAddress.split('/')[0])
    if (!normalizedResult.status || !normalizedResult.data) return { status: false }
    const normalizedIp = normalizedResult.data

    const ip = ipaddr.parse(normalizedIp)

    // 非 global unicast 的 IPv6 不参与网段归并（loopback / linkLocal / uniqueLocal / reserved ...）
    if (ip.kind() === 'ipv6' && ip.range() !== 'unicast') return { status: true, subject: normalizedIp }

    const isIpv4 = ip.kind() === 'ipv4'
    const fullLength = isIpv4 ? 32 : 128
    const prefixLength = isIpv4 ? (lengthConfig?.v4 ?? 32) : (lengthConfig?.v6 ?? 64)

    if (!Number.isInteger(prefixLength) || prefixLength < 0 || prefixLength > fullLength) return { status: false }

    // 满长度前缀没有归并意义，直接返回单地址，避免 key 里多出 `/32`、`/128` 噪音
    if (prefixLength === fullLength) return { status: true, subject: normalizedIp }

    const prefixResult = ipPrefix(normalizedIp, prefixLength)
    if (!prefixResult.status || !prefixResult.data) return { status: false }

    return { status: true, subject: prefixResult.data }
}
