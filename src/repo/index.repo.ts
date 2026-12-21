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

const als = new AsyncLocalStorage<PrismaClient>()

export const runInTransaction = async <T>(callback: () => Promise<T>) => {
    return prisma.$transaction((tx) => {
        return als.run(tx as PrismaClient, callback)
    })
}

export const runOutsideTransaction = <T>(callback: () => T): T => {
    return als.exit(callback)
}

const db = new Proxy(prisma, {
    get(target, prop, receiver) {
        const tx = als.getStore()
        return Reflect.get(tx || target, prop, receiver)
    }
})

export { db }
