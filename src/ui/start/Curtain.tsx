import { useEffect, useEffectEvent, type CSSProperties, type ReactNode } from 'react'
import css from './Curtain.module.css'

const PER_SIDE = 11
/** The slowest fold has come to rest after this long, in milliseconds. */
const OPENING = 1250

/** Folds of slightly uneven width. The middle ones move first and push the others to the side. */
const folds = (() => {
  const widths = Array.from({ length: PER_SIDE }, (_, i) => 1 + 0.22 * Math.sin(i * 2.3 + 0.7))
  const total = widths.reduce((a, b) => a + b, 0)
  const left: { x: number; w: number; to: number; lag: number }[] = []
  let x = 0
  widths.forEach((raw, i) => {
    const w = (raw / total) * 50
    left.push({ x, w, to: x * 0.17 - 1.5, lag: (PER_SIDE - 1 - i) * 22 })
    x += w
  })
  const right = left.map((f) => ({ x: 100 - f.x - f.w, w: f.w, to: 100 - f.to - f.w * 0.17, lag: f.lag }))
  return [...left, ...right.reverse()]
})()

/** A photo booth curtain. Children are printed on the cloth and fold up with it. */
export function Curtain({ open, className = '', children, onOpened }: { open: boolean; className?: string; children?: ReactNode; onOpened?: () => void }) {
  const opened = useEffectEvent(() => onOpened?.())
  // a timer, because a curtain that fades, or a page in the background, never reports the end of the folds
  useEffect(() => {
    if (!open) return
    const timer = setTimeout(opened, OPENING)
    return () => clearTimeout(timer)
  }, [open])
  return (
    <div className={`${css.curtain} ${open ? css.open : ''} ${className}`} aria-hidden>
      <div className={css.rail} />
      {folds.map((f) => (
        <div key={f.x} className={css.fold} style={{ '--x': f.x, '--w': f.w, '--to': f.to, '--lag': f.lag } as CSSProperties}>
          {children && <div className={css.print}>{children}</div>}
        </div>
      ))}
      <div className={css.shade} />
    </div>
  )
}
