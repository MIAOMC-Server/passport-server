// TODO: 当前版本的 SiteOptions 还未实现，当前仅定义了 Option 结构，后续会使用类型体操推断 Key 和 Value 的类型，并实施 SiteOptions 的接口

type SiteOptionItemType<T> = {
    __passportOptionType: true
    payload: T
}

export interface SiteOptionsSchema {
    site: {
        brand: {
            title: SiteOptionItemType<string>
            description: SiteOptionItemType<string>
            logoUrl: SiteOptionItemType<string>
            announcement: SiteOptionItemType<string>
        }
        account: {
            allowRegistrationDirectly: SiteOptionItemType<boolean>
        }
    }
}

type IsLeaf<T> = T extends { __passportOptionType: true } ? true : false

type Leaves<T, Prefix extends string = ''> = {
    [K in keyof T]: IsLeaf<T[K]> extends true ? `${Prefix}${K & string}` : Leaves<T[K], `${Prefix}${K & string}.`>
}[keyof T]

export type SiteOptions = Leaves<SiteOptionsSchema>

type DetailOf<T, Path extends string> = Path extends `${infer Head}.${infer Tail}`
    ? Head extends keyof T
        ? DetailOf<T[Head], Tail>
        : never
    : Path extends keyof T
      ? T[Path] extends { __passportOptionType: true; payload: infer P }
          ? P
          : never
      : never

export type SiteOptionValue<A extends SiteOptions> = DetailOf<SiteOptionsSchema, A>

export const SITE_OPTION_KEYS = [
    'site.brand.title',
    'site.brand.description',
    'site.brand.logoUrl',
    'site.brand.announcement',
    'site.account.allowRegistrationDirectly'
] as const satisfies readonly SiteOptions[]

export const SITE_OPTION_DEFAULTS: { [K in SiteOptions]: SiteOptionValue<K> } = {
    'site.brand.title': 'MIAOMC Passport',
    'site.brand.description': '',
    'site.brand.logoUrl': '',
    'site.brand.announcement': '',
    'site.account.allowRegistrationDirectly': false
}
