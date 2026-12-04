import { normalizeCallbackUrls, normalizeSingleUrl } from '@util/common.util'

describe('normalizeCallbackUrls', () => {
    it('accepts http and https URLs and trims trailing slash on non-root paths', () => {
        const res = normalizeCallbackUrls(['https://example.com/callback/', 'http://localhost:3000'])

        expect(res.status).toBe(true)
        expect(res.data).toEqual(['https://example.com/callback', 'http://localhost:3000/'])
    })

    it.each(['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:msgbox(1)', 'not-a-url'])(
        'rejects non-http(s) or malformed URL: %s',
        (url) => {
            const res = normalizeCallbackUrls(['https://ok.example.com', url])

            expect(res.status).toBe(false)
            expect(res.data).toEqual([])
        }
    )

    it('normalizeSingleUrl rejects javascript: scheme', () => {
        expect(normalizeSingleUrl('javascript:alert(1)').status).toBe(false)
    })
})
