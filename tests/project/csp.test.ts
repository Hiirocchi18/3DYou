import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CSP, withCsp } from '@/project/csp'

const rules = new Map(CSP.split(';').map((rule) => {
  const [name, ...sources] = rule.trim().split(/\s+/)
  return [name, sources] as const
}))

/** What a page asks for that the policy would refuse. */
function refused(html: string): string[] {
  const out: string[] = []
  for (const [, attributes, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) if (!/\bsrc=/.test(attributes) && body.trim()) out.push(`inline script: ${body.trim().slice(0, 40)}`)
  for (const [, url] of html.matchAll(/<(?:script|link|img|iframe|source|video|audio)\b[^>]*?\b(?:src|href)=["']?([^"'\s>]+)/g)) if (/^(?:[a-z]+:)?\/\//i.test(url) || /^data:text/i.test(url)) out.push(`other origin: ${url}`)
  for (const [tag] of html.matchAll(/<[^>]+\son[a-z]+=/g)) out.push(`inline handler: ${tag}`)
  return out
}

describe('content security policy', () => {
  it('allows this site only', () => {
    expect(rules.get('default-src')).toEqual(["'self'"])
    const known = /^('self'|'none'|'wasm-unsafe-eval'|'unsafe-inline'|blob:|data:)$/
    for (const [name, sources] of rules) for (const source of sources) expect(`${name} ${source}`, 'a foreign or unknown source').toMatch(new RegExp(`^${name} ${known.source.slice(1)}`))
    expect(CSP).not.toMatch(/https?:|\*/)
  })
  it('never lets text run as a script', () => {
    const scripts = rules.get('script-src') ?? []
    expect(scripts).toContain("'wasm-unsafe-eval'")
    expect(scripts).not.toContain("'unsafe-eval'")
    expect(scripts).not.toContain("'unsafe-inline'")
    expect(rules.get('object-src')).toEqual(["'none'"])
  })
  it('stands before anything it has to guard', () => {
    const html = withCsp('<!doctype html><html><head><meta charset="utf-8"><script type="module" src="./a.js"></script></head></html>')
    expect(html.indexOf('Content-Security-Policy')).toBeGreaterThan(0)
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<script'))
    expect(html.match(/Content-Security-Policy/g)).toHaveLength(1)
    // a second run must not add another
    expect(withCsp(html)).toBe(html)
  })
  it('fits the page of the app', () => expect(refused(readFileSync('index.html', 'utf8'))).toEqual([]))

  // only when somebody has built the site
  it.skipIf(!existsSync('dist/index.html'))('fits the built page', () => {
    const html = readFileSync('dist/index.html', 'utf8')
    expect(refused(html)).toEqual([])
    if (html.includes('Content-Security-Policy')) expect(html).toContain(CSP)
    const styles = readdirSync('dist/assets').filter((f) => f.endsWith('.css'))
    for (const file of styles) expect(readFileSync(`dist/assets/${file}`, 'utf8'), file).not.toMatch(/url\(["']?(?:https?:)?\/\//)
  })
})
