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

type Tape = ScanMarks['tapes'][number]

/** Most of what is measured has to be inside the photo: a label on its rim, for a leg that nobody sees, looks like a mistake. */
export function inPhoto({ id, points }: Pick<Tape, 'id' | 'points'>): boolean {
  if (id === 'height') return true
  let inside = 0
  for (let i = 0; i < points.length; i += 2) if (points[i] > 0 && points[i] < 1 && points[i + 1] > 0 && points[i + 1] < 1) inside++
  return inside >= points.length / 4
}

/** A tape with its label, placed so that face and body stay visible. */
function laid({ id, points, metres }: Tape, w: number, h: number, units: Units) {
  const n = points.length / 2
  const at = (i: number) => [points[i * 2] * w, points[i * 2 + 1] * h]
  const text = metres === null ? NAMES[id] : `${NAMES[id]} ${(id === 'height' ? heightText : lengthText)(metres, units)}`
  const wide = text.length * h * 0.0118 + h * 0.024
  const gap = h * 0.014
  let shown = points
  let [x, y] = at(Math.floor(n / 2))
  let onRight = true
  if (id === 'height') {
    // on top of the tape like a hook, or below it when the head touches the edge of the photo
    const [top, low] = [at(0), at(n - 1)]
    y = top[1] > h * 0.05 ? top[1] - h * 0.022 : low[1] + h * 0.022
    x = Math.min(w - wide - gap, Math.max(gap, top[0] - wide / 2)) - gap
  } else if (id === 'shoulders') {
    const [a, b] = [at(0), at(n - 1)]
    // the measured one runs over the neck; seen from the front it is a straight line
    shown = Float32Array.from([points[0], points[1], points[n * 2 - 2], points[n * 2 - 1]])
    // beside the shoulder on the left of the picture, away from the face and from the label of the arm
    ;[x, y] = a[0] < b[0] ? a : b
    x -= gap
    onRight = x - gap - wide < 0
  } else onRight = x + gap + wide < w
  return { id, d: line(shown, w, h), text, wide, x: onRight ? x + gap : x - gap - wide, y: Math.min(h * 0.96, Math.max(h * 0.03, y)) }
}

/** What has been found so far, drawn over the photo: outline, points and measuring tapes. */
export function Marks({ marks, aspect, units }: { marks: ScanMarks; aspect: number; units: Units }) {
  const w = 1000 * Math.min(1, aspect)
  const h = w / aspect
  const tapes = marks.tapes.filter(inPhoto).map((tape) => laid(tape, w, h, units))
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
      {tapes.map(({ id, d }) => (
        <g key={id} className={css.tapeMark}>
          <path d={d} strokeWidth={h * 0.0135} className={css.tapeEdge} />
          <path d={d} strokeWidth={h * 0.0105} className={css.tapeBand} />
          <path d={d} strokeWidth={h * 0.0105} className={css.tapeTicks} strokeDasharray={`${h * 0.0013} ${h * 0.0075}`} />
        </g>
      ))}
      {tapes.map(({ id, text, wide, x, y }) => (
        <g key={id} className={css.tapeMark}>
          <g transform={`translate(${x} ${y})`}>
            <rect y={-h * 0.016} width={wide} height={h * 0.032} rx={h * 0.005} />
            <text x={wide / 2} y={h * 0.0075} fontSize={h * 0.0215} textAnchor="middle">
              {text}
            </text>
          </g>
        </g>
      ))}
    </svg>
  )
}
