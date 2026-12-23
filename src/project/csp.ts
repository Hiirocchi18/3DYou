/**
 * What the published page may do. Written into index.html as a meta tag by the build, because static hosts
 * often cannot send headers. Nothing may be loaded from, or sent to, any other origin.
 */
const RULES: Record<string, string> = {
  'default-src': "'self'",
  // the networks are WebAssembly
  'script-src': "'self' 'wasm-unsafe-eval'",
  // ONNX Runtime and MediaPipe start helper threads from blob: URLs
  'worker-src': "'self' blob:",
  'style-src': "'self'",
  // photos, thumbnails and pictures made here are blob: URLs, small drawings in the styles are data: URLs
  'img-src': "'self' blob: data:",
  'media-src': "'self' blob:",
  'font-src': "'self'",
  'connect-src': "'self' blob: data:",
  'manifest-src': "'self'",
  'object-src': "'none'",
  'frame-src': "'none'",
  'base-uri': "'none'",
  'form-action': "'none'",
}

export const CSP = Object.entries(RULES)
  .map(([name, value]) => `${name} ${value}`)
  .join('; ')

/**
 * Puts the policy first in the head of a page. For vite.config.ts:
 * `{ name: 'csp', apply: 'build', transformIndexHtml: withCsp }`. The development server needs inline
 * scripts, so the policy belongs to the build alone.
 */
export function withCsp(html: string): string {
  if (html.includes('http-equiv="Content-Security-Policy"')) return html
  if (!/<meta charset="[^"]*" ?\/?>/i.test(html)) throw new Error('The page has no charset tag to put the policy behind')
  return html.replace(/<meta charset="[^"]*" ?\/?>/i, (charset) => `${charset}\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />\n    <meta name="referrer" content="no-referrer" />`)
}
