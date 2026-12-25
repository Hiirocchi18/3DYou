import { X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { useAvatar } from '@/avatar/store'
import { Button } from '@/ui/kit'
import css from './stage.module.css'
import { useSession } from './session'

/** The photo on one side of a line and the avatar, seen through the same lens, on the other. */
export function Compare() {
  const session = useSession()
  const photo = useAvatar((s) => s.scan?.photo)
  // the line starts on the face, so that both halves of it can be compared at once
  const [share, setShare] = useState(() => Math.min(0.8, Math.max(0.2, session?.across() || 0.5)))
  const frame = useRef<HTMLDivElement>(null)

  const draw = useCallback((canvas: HTMLCanvasElement | null) => {
    if (!canvas || !photo) return
    canvas.width = photo.width
    canvas.height = photo.height
    canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(photo.data), photo.width, photo.height), 0, 0)
  }, [photo])

  // the photo stays on the avatar when the window changes or the stage is zoomed back
  useEffect(() => {
    if (!session) return
    let before = ''
    return session.stage.onFrame(() => {
      const f = session.photoFrame()
      if (!f || !frame.current) return
      const now = `translate(${f.left.toFixed(1)}px, ${f.top.toFixed(1)}px)|${f.width.toFixed(1)}|${f.height.toFixed(1)}`
      if (now === before) return
      before = now
      Object.assign(frame.current.style, { transform: now.split('|')[0], width: `${f.width}px`, height: `${f.height}px` })
    })
  }, [session])

  // while comparing, a resize has to fit the photo again
  useEffect(() => {
    if (!session) return
    const fit = new ResizeObserver(() => session.stage.show('photo', session.view, false))
    fit.observe(session.stage.canvas)
    return () => fit.disconnect()
  }, [session])

  return (
    <div className={css.compare} style={{ '--share': share } as CSSProperties}>
      <div className={css.photoSide}>
        <div ref={frame} className={css.photoFrame}>
          <canvas ref={draw} />
        </div>
      </div>
      <span className={css.wipeLine} aria-hidden />
      <span className={css.sideLabel} data-side="photo" aria-hidden>Photo</span>
      <span className={css.sideLabel} data-side="avatar" aria-hidden>Avatar</span>
      <input className={css.wipe} type="range" min={0} max={1} step={0.005} value={share} autoFocus aria-label="How much of the photo is shown" aria-valuetext={`${Math.round(share * 100)} % photo`} onChange={(e) => setShare(Number(e.target.value))} />
      <Button className={css.endCompare} icon={X} onClick={() => session?.compare(false)}>
        Stop comparing
      </Button>
    </div>
  )
}
