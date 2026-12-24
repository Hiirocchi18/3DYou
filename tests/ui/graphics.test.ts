import { afterEach, describe, expect, it, vi } from 'vitest'
import { canDraw } from '@/ui/start/graphics'

const browser = (webgl: object | null, adapter?: object | null) => {
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => webgl }) })
  vi.stubGlobal('navigator', adapter === undefined ? {} : { gpu: { requestAdapter: async () => adapter } })
}
afterEach(() => vi.unstubAllGlobals())

describe('graphics of a browser', () => {
  it('is enough with either way to draw, and gives the test context back', async () => {
    const loseContext = vi.fn()
    browser({ getExtension: () => ({ loseContext }) })
    expect(await canDraw()).toBe(true)
    expect(loseContext).toHaveBeenCalled()
    browser(null, {})
    expect(await canDraw()).toBe(true)
  })

  it('is missing without both', async () => {
    browser(null)
    expect(await canDraw()).toBe(false)
    browser(null, null)
    expect(await canDraw()).toBe(false)
  })
})
