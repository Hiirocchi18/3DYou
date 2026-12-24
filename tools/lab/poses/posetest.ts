import { loadModel } from '@/photo/models'
import { mediapipeTask } from '@/photo/vision'
import { cut, findPeople, listPeople } from '@/photo/vision'
const MIRROR = [0, 4, 5, 6, 1, 2, 3, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 18, 17, 20, 19, 22, 21, 24, 23, 26, 25, 28, 27, 30, 29, 32, 31]
interface Variant { name: string; heavy?: boolean; flip?: boolean; turn?: number; upper?: number; scale?: number; dx?: number }
let big: Uint8Array | null = null
async function heavy(canvas: OffscreenCanvas) {
  big ??= new Uint8Array(await (await fetch('/@fs/tmp/claude-0/s/339152170138/scratchpad/lab/pose_heavy.task')).arrayBuffer())
  const task = await mediapipeTask((api: any, files: any) => api.PoseLandmarker.createFromOptions(files, { baseOptions: { modelAssetBuffer: big!.slice(), delegate: 'CPU' }, runningMode: 'IMAGE', numPoses: 1 }))
  try { return task.detect(canvas) } finally { task.close() }
}
;(window as any).poses = async (url: string, variants: Variant[]) => {
  const photo = await createImageBitmap(await (await fetch(url)).blob())
  const [box] = await listPeople(photo)
  const out: any[] = []
  for (const v of variants) {
    const base = { cx: box.x + box.width / 2 + (v.dx ?? 0) * box.height, cy: box.y + box.height * (v.upper ? 0.24 : 0.45), half: (v.upper ? box.height * v.upper : Math.max(box.height * 0.68, box.width * 0.62)) * (v.scale ?? 1) }
    const size = 1024
    const canvas = new OffscreenCanvas(size, size), g = canvas.getContext('2d')!
    g.fillStyle = '#808080'; g.fillRect(0, 0, size, size)
    g.translate(size / 2, size / 2); if (v.flip) g.scale(-1, 1); g.rotate(((v.turn ?? 0) * Math.PI) / 180); const k = size / 2 / base.half; g.scale(k, k); g.translate(-base.cx, -base.cy); g.drawImage(photo, 0, 0)
    const m = g.getTransform().inverse()
    const t0 = performance.now()
    const found = v.heavy ? await heavy(canvas) : await findPeople(canvas, 1)
    const time = performance.now() - t0
    if (!found.landmarks.length) { out.push({ ...v, none: true }); continue }
    const pts = found.landmarks[0].map((p) => { const q = m.transformPoint({ x: p.x * size, y: p.y * size }); return [q.x, q.y, p.visibility ?? 1] })
    const fixed = v.flip ? MIRROR.map((i) => pts[i]) : pts
    out.push({ name: v.name, time: Math.round(time), pts: fixed })
  }
  return { width: photo.width, height: photo.height, out }
}
;(window as any).ready = true
void cut
;(window as any).hands = async (url: string, crops: { name: string; y: number; half: number; x?: number }[], count = 4) => {
  const photo = await createImageBitmap(await (await fetch(url)).blob())
  const found = await findPeople(cut(photo, { cx: photo.width / 2, cy: photo.height / 2, half: Math.max(photo.width, photo.height) / 2 }, 1024).canvas, 1)
  const half0 = Math.max(photo.width, photo.height) / 2
  const pts = found.landmarks[0].map((p) => [photo.width / 2 + (p.x * 2 - 1) * half0, photo.height / 2 + (p.y * 2 - 1) * half0, p.visibility ?? 1])
  const shoulders = [(pts[11][0] + pts[12][0]) / 2, (pts[11][1] + pts[12][1]) / 2]
  const tall = Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1]))
  const model = await loadModel('hand')
  const task = await mediapipeTask((api: any, files: any) => api.HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetBuffer: model.slice(), delegate: 'CPU' }, runningMode: 'IMAGE', numHands: count, minHandDetectionConfidence: 0.3, minHandPresenceConfidence: 0.3 }))
  const out: any[] = []
  for (const c of crops) {
    const crop = { cx: shoulders[0] + (c.x ?? 0) * tall, cy: shoulders[1] + c.y * tall, half: c.half * tall }
    const t0 = performance.now()
    const r = task.detect(cut(photo, crop, 1024).canvas)
    out.push({ name: c.name, time: Math.round(performance.now() - t0), crop, hands: r.landmarks.map((l: any, i: number) => ({ side: r.handedness[i][0].categoryName, score: r.handedness[i][0].score, points: l.map((p: any) => [crop.cx + (p.x * 2 - 1) * crop.half, crop.cy + (p.y * 2 - 1) * crop.half]) })) })
  }
  task.close()
  return { pts, tall, out }
}
import { armsOf, poseIn } from '@/photo/vision'
import { pixelsPerMetre } from '@/photo/scale'
;(window as any).arms = async (url: string) => {
  const photo = await createImageBitmap(await (await fetch(url)).blob())
  const [box] = await listPeople(photo)
  const rough = { cx: box.x + box.width / 2, cy: box.y + box.height * 0.45, half: Math.max(box.height * 0.68, box.width * 0.62) }
  const t0 = performance.now()
  const seen = (await poseIn(photo, rough))!
  const t1 = performance.now()
  const { pose, hands } = await armsOf(photo, seen, rough, () => {})
  const list = (p: any[]) => p.map((q) => [q.x, q.y, q.visibility])
  return { width: photo.width, height: photo.height, ppm: pixelsPerMetre(seen), time: [Math.round(t1 - t0), Math.round(performance.now() - t1)], out: [{ name: 'seen', pts: list(seen) }, { name: 'settled', pts: list(pose) }], hands: { l: hands.l && Array.from(hands.l.points), r: hands.r && Array.from(hands.r.points) }, scores: [hands.l && hands.l.side + hands.l.score.toFixed(2), hands.r && hands.r.side + hands.r.score.toFixed(2)] }
}
