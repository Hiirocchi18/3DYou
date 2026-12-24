/** armmarks.ts keys...: what the networks say about shoulders, elbows, wrists: place in the photo as shares of its size, visibility, and whether a hand was found */
import { loadReading } from './lib'
for (const key of process.argv.slice(2)) {
  const r: any = await loadReading(key), say = (i: number) => { const p = r.pose[i]; return `${(p.x / r.width).toFixed(2)},${(p.y / r.height).toFixed(2)} v${p.visibility.toFixed(2)}` }
  console.log(key, `${r.width}x${r.height}`, 'left: shoulder', say(11), 'elbow', say(13), 'wrist', say(15), r.hands?.l ? 'HAND' : 'no hand', '| right: shoulder', say(12), 'elbow', say(14), 'wrist', say(16), r.hands?.r ? 'HAND' : 'no hand')
}
