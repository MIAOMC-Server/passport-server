#!/usr/bin/env tsx

/**
 * i18n 键验证脚本
 * 检查 i18n.json 和 i18n.type.ts 中的键是否一致
 *
 * 使用方式：tsx scripts/validate-i18n.ts
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const rootDir = path.resolve(__dirname, '..')
const i18nJsonPath = path.join(rootDir, 'i18n.json')
const i18nTypePath = path.join(rootDir, 'src/types/i18n.type.ts')

/**
 * 从对象中递归提取所有点分路径的键
 */
function extractAllKeys(obj: Record<string, unknown>): Set<string> {
    const keys = new Set<string>()

    function traverse(current: unknown, currentPath: string): void {
        if (typeof current === 'object' && current !== null && !Array.isArray(current)) {
            for (const key in current) {
                if (Object.prototype.hasOwnProperty.call(current, key)) {
                    const newPath = currentPath ? `${currentPath}.${key}` : key
                    const value = (current as Record<string, unknown>)[key]

                    if (typeof value === 'string') {
                        keys.add(newPath)
                    } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
                        traverse(value, newPath)
                    }
                }
            }
        }
    }

    traverse(obj, '')
    return keys
}

/**
 * 从 I18N_KEYS 对象中提取所有定义的值
 */
function extractI18nTypeKeys(typeContent: string): Set<string> {
    const keys = new Set<string>()

    // 使用正则表达式匹配所有形如 'message.xxx' 或 'error.xxx' 的字符串
    const regex = /['"`]((?:message|error)\.[\w.]*)[`']/g
    let match: RegExpExecArray | null

    while ((match = regex.exec(typeContent)) !== null) {
        keys.add(match[1])
    }

    return keys
}

function main(): void {
    console.log('\n📋 i18n 键验证\n')

    try {
        // 读取 i18n.json
        const i18nJsonContent = fs.readFileSync(i18nJsonPath, 'utf-8')
        const i18nData = JSON.parse(i18nJsonContent) as Record<string, unknown>
        const jsonKeys = extractAllKeys(i18nData)

        // 读取 i18n.type.ts
        const typeContent = fs.readFileSync(i18nTypePath, 'utf-8')
        const typeKeys = extractI18nTypeKeys(typeContent)

        // 找出差异
        const keysOnlyInJson = [...jsonKeys].filter((key) => !typeKeys.has(key))
        const keysOnlyInType = [...typeKeys].filter((key) => !jsonKeys.has(key))

        let hasErrors = false

        // 输出 i18n.json 中多余的键
        if (keysOnlyInJson.length > 0) {
            console.log('❌ i18n.json 中定义但 i18n.type.ts 中未定义的键：')
            keysOnlyInJson.forEach((key) => {
                console.log(`   - ${key}`)
            })
            console.log()
            hasErrors = true
        }

        // 输出 i18n.type.ts 中多余的键
        if (keysOnlyInType.length > 0) {
            console.log('❌ i18n.type.ts 中定义但 i18n.json 中不存在的键：')
            keysOnlyInType.forEach((key) => {
                console.log(`   - ${key}`)
            })
            console.log()
            hasErrors = true
        }

        // 输出统计信息
        console.log(`📊 统计信息：`)
        console.log(`   i18n.json 中的键数: ${jsonKeys.size}`)
        console.log(`   i18n.type.ts 中的键数: ${typeKeys.size}`)
        console.log()

        if (!hasErrors) {
            console.log('✅ 所有 i18n 键都正确匹配！\n')
            process.exit(0)
        } else {
            console.log('⚠️  请修复上述不匹配的键\n')
            process.exit(1)
        }
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error)
        console.error('❌ 验证失败：', errorMessage)
        process.exit(1)
    }
}

main()
