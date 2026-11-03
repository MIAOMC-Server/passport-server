#!/usr/bin/env tsx

/**
 * 把生成的 Cache Key 还原成可读形式（运维 / 排查用）
 *
 *   pnpm explain:key 'user:email:dXNlckBleGFtcGxlLmNvbQ:register:lock'
 *   pnpm explain:key <key1> <key2> ...
 *
 * key 的变量段是 base64url，直接把从 redis-cli 里拿到的 key 贴进来即可。
 */

import { CACHE_KEY_REGISTRY } from '../src/types/cache.type'
import { decodeCacheKey } from '../src/util/cacheKey.util'

interface MatchedEntry {
    action: string
    kind: string
    readable: string
}

const isPlaceholder = (segment: string): boolean => /^\{\w+\}$/.test(segment)

/**
 * 用已登记的模板去匹配 key：段数一致 + 所有非占位符段字面量相同，即视为命中。
 * 不能靠正则猜段 —— 字面量段（如 'data'）本身也符合 base64url 字母表。
 */
const matchKey = (key: string): MatchedEntry | null => {
    const segments = key.split(':')

    for (const [action, builder] of Object.entries(CACHE_KEY_REGISTRY)) {
        const templateSegments = builder.template.split(':')
        if (templateSegments.length !== segments.length) continue

        const matches = templateSegments.every(
            (segment, index) => isPlaceholder(segment) || segment === segments[index]
        )
        if (!matches) continue

        return { action, kind: builder.kind, readable: decodeCacheKey(builder.template, key) }
    }

    return null
}

const keys = process.argv.slice(2)

if (keys.length === 0) {
    console.error('用法: tsx scripts/explain-cache-key.ts <key> [key...]')
    process.exit(1)
}

for (const key of keys) {
    const matched = matchKey(key)

    if (!matched) {
        console.log(`\n✗ ${key}\n  未匹配到已登记的模板`)
        continue
    }

    console.log(`\n✓ ${matched.readable}`)
    console.log(`  action = ${matched.action}`)
    console.log(`  kind   = ${matched.kind}`)
    console.log(`  raw    = ${key}`)
}
