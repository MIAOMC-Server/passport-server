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
        landing: {
            heroSubtitle: SiteOptionItemType<string>
            heroTitle: SiteOptionItemType<string>
            heroDescription: SiteOptionItemType<string>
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
    'site.landing.heroSubtitle',
    'site.landing.heroTitle',
    'site.landing.heroDescription',
    'site.account.allowRegistrationDirectly'
] as const satisfies readonly SiteOptions[]

export const SITE_OPTION_DEFAULTS: { [K in SiteOptions]: SiteOptionValue<K> } = {
    'site.brand.title': 'MIAOMC Passport',
    'site.brand.description': '',
    'site.brand.logoUrl': '',
    'site.brand.announcement': '',
    'site.landing.heroSubtitle': '一个账号即可访问',
    'site.landing.heroTitle': '所有 MIAOMC 服务',
    'site.landing.heroDescription':
        '安全、可信的 MIAOMC 统一鉴权服务。\n使用统一控制台来畅游生态，构建并管理您的身份。',
    'site.account.allowRegistrationDirectly': false
}

/**
 * 显式声明允许向匿名访客公开的站点配置白名单。
 * 未来若在 SiteOptions 中新增内部或敏感配置，默认不会暴露给公开接口。
 */
export const PUBLIC_SITE_OPTION_KEYS = [
    'site.brand.title',
    'site.brand.description',
    'site.brand.logoUrl',
    'site.brand.announcement',
    'site.landing.heroSubtitle',
    'site.landing.heroTitle',
    'site.landing.heroDescription',
    'site.account.allowRegistrationDirectly'
] as const satisfies readonly SiteOptions[]

export type PublicSiteOptionKey = (typeof PUBLIC_SITE_OPTION_KEYS)[number]

export interface PublicSiteConfigs {
    brand: {
        title: string
        description: string
        logoUrl: string
        announcement: string
    }
    landing: {
        heroSubtitle: string
        heroTitle: string
        heroDescription: string
    }
    account: {
        allowRegistrationDirectly: boolean
    }
}
