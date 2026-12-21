import 'dotenv/config'

import { AsyncLocalStorage } from 'node:async_hooks'

import { PrismaClient } from '@generated/prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { appConfig } from '@util/getConfig.util'

const DATABASE_URL = appConfig('DATABASE_URL', 'string')
const connectionString = `${DATABASE_URL}`

const adapter = new PrismaPg({ connectionString })
const prisma = new PrismaClient({ adapter })

process.on('beforeExit', async () => {
    await prisma.$disconnect()
})

interface TransactionStore {
    tx: PrismaClient
    afterCommitHooks: Array<() => void>
}

const als = new AsyncLocalStorage<TransactionStore>()

export const runInTransaction = async <T>(callback: () => Promise<T>): Promise<T> => {
    const afterCommitHooks: Array<() => void> = []
    const result = await prisma.$transaction((tx) => {
        return als.run({ tx: tx as PrismaClient, afterCommitHooks }, callback)
    })
    for (const hook of afterCommitHooks) {
        try {
            hook()
        } catch (err) {
            console.error('[repo/index] After-commit hook threw synchronously:', err)
        }
    }
    return result
}

/**
 * 若当前处于 `runInTransaction` 事务上下文中，注册一个仅在事务成功提交后执行的回调并返回 `true`；
 * 若事务回滚则不会执行。若当前不在事务中，返回 `false`。
 */
export const onTransactionCommit = (hook: () => void): boolean => {
    const store = als.getStore()
    if (!store) return false
    store.afterCommitHooks.push(hook)
    return true
}

export const runOutsideTransaction = <T>(callback: () => T): T => {
    return als.exit(callback)
}

const db = new Proxy(prisma, {
    get(target, prop, receiver) {
        const store = als.getStore()
        return Reflect.get(store?.tx || target, prop, receiver)
    }
})

export { db }
