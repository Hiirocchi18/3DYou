import type { ScanMarks } from '@/scan'
import { heightText, lengthText, type Units } from '@/ui/format'
import css from './Measure.module.css'

const line = (points: Float32Array, w: number, h: number, close = false) => {
  let d = ''
  for (let i = 0; i < points.length; i += 2) d += `${i ? 'L' : 'M'}${(points[i] * w).toFixed(1)} ${(points[i + 1] * h).toFixed(1)}`
  return close ? `${d}Z` : d
}
/** Lines without length, which round caps turn into dots: one path instead of hundreds of circles. */
const dots = (points: Float32Array, w: number, h: number) => {
  let d = ''
  for (let i = 0; i < points.length; i += 2) d += `M${(points[i] * w).toFixed(1)} ${(points[i + 1] * h).toFixed(1)}h0`
  return d
}

const FINGERS = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12], [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [0, 17]]
const hand = (points: Float32Array, w: number, h: number) =>
  FINGERS.map((list) => line(Float32Array.from(list.flatMap((i) => [points[i * 2], points[i * 2 + 1]])), w, h)).join('')

const NAMES = { height: 'Height', shoulders: 'Shoulders', arm: 'Arm', leg: 'Leg' }

/** What has been found so far, drawn over the photo: outline, points and measuring tapes. */
export function Marks({ marks, aspect, units }: { marks: ScanMarks; aspect: number; units: Units }) {
  const w = 1000 * Math.min(1, aspect)
  const h = w / aspect
  return (
    <svg className={css.marks} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      {marks.outline && (
        <g className={css.outline}>
          <path d={line(marks.outline, w, h, true)} pathLength={1} />
          <path d={line(marks.outline, w, h, true)} pathLength={1} />
        </g>
      )}
      {marks.face && <path className={css.points} d={dots(marks.face, w, h)} />}
      {marks.hands.map((points, i) => (
        <g key={i} className={css.hand}>
          <path d={hand(points, w, h)} />
          <path d={dots(points, w, h)} />
        </g>
      ))}
      {marks.tapes.map(({ id, points, metres }) => {
        const d = line(points, w, h)
        const n = points.length / 2
        const middle = id === 'height' ? [points[0], points[1]] : [points[Math.floor(n / 2) * 2], points[Math.floor(n / 2) * 2 + 1]]
        const right = middle[0] > 0.68
        const text = metres === null ? NAMES[id] : `${NAMES[id]} ${(id === 'height' ? heightText : lengthText)(metres, units)}`
        const wide = text.length * h * 0.0125 + h * 0.022
        const x = middle[0] * w + (right ? -wide - h * 0.012 : h * 0.012)
        const y = Math.min(h * 0.96, Math.max(h * 0.03, middle[1] * h))
        return (
          <g key={id} className={css.tapeMark}>
            <path d={d} strokeWidth={h * 0.0135} className={css.tapeEdge} />
            <path d={d} strokeWidth={h * 0.0105} className={css.tapeBand} />
            <path d={d} strokeWidth={h * 0.0105} className={css.tapeTicks} strokeDasharray={`${h * 0.0013} ${h * 0.0075}`} />
            <g transform={`translate(${x} ${y})`}>
              <rect y={-h * 0.016} width={wide} height={h * 0.032} rx={h * 0.005} />
              <text x={wide / 2} y={h * 0.0075} fontSize={h * 0.0215} textAnchor="middle">
                {text}
              </text>
            </g>
          </g>
        )
      })}
    </svg>
  )
}
