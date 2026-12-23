/** Everything that lies on the picture: shots, transport, what is being worked on, comparing and posing. */
import { Footprints, Hand, Pause, PersonStanding, Play, RotateCcw, ScanFace, SwitchCamera, UserRound, X, type LucideIcon } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { patch, useAvatar } from '@/avatar/store'
import { clipInfo, POSES } from '@/motion'
import type { Shot } from '@/render'
import { LIGHTS } from '@/render'
import { PARTS, useStudio, type Part } from '@/studio/state'
import { IconButton, Notice, Spinner } from '@/ui/kit'
import { timeText } from '@/ui/format'
import { Compare } from './Compare'
import { garmentLabel } from './garments'
import { PoseEditor } from './PoseEditor'
import css from './stage.module.css'
import { useSession } from './session'

const SHOTS: { id: Shot; label: string; icon: LucideIcon }[] = [
  { id: 'full', label: 'Whole figure', icon: PersonStanding },
  { id: 'bust', label: 'Head and shoulders', icon: UserRound },
  { id: 'face', label: 'Face', icon: ScanFace },
  { id: 'hands', label: 'Hands', icon: Hand },
  { id: 'feet', label: 'Shoes', icon: Footprints },
  { id: 'back', label: 'From behind', icon: SwitchCamera },
]

export function clipLabel(id: string): string {
  if (id === 'photo') return 'Pose of the photo'
  if (id === 'pose') return 'Your own pose'
  return clipInfo(id)?.label ?? POSES.find((p) => p.id === id)?.label ?? 'Standing'
}

export function StageOverlays() {
  const comparing = useStudio((s) => s.comparing)
  const posing = useStudio((s) => s.posing)
  const filming = useStudio((s) => s.filming)
  return (
    <>
      <StageKeys />
      {comparing ? <Compare /> : posing ? <PoseEditor /> : !filming && <Shots />}
      {!comparing && !posing && !filming && <PhotoPrint />}
      {!comparing && !posing && !filming && <Transport />}
      {!filming && <Working />}
      <Said />
    </>
  )
}

/** A focusable layer that says what is shown and turns the camera with the arrow keys. The pointer goes through to the canvas. */
function StageKeys() {
  const session = useSession()
  const spec = useAvatar((s) => s.spec)
  const scan = useAvatar((s) => s.scan)
  const worn = spec.outfit.map((item) => garmentLabel(item.garment, scan).toLowerCase())
  const light = LIGHTS.find((l) => l.id === spec.scene.light)?.label.toLowerCase()
  const text = `3D avatar “${spec.name}”, ${worn.length ? `wearing ${worn.join(', ')}` : 'wearing a plain tank top and shorts'}. ${spec.motion.playing ? 'Movement' : 'Paused in'}: ${clipLabel(spec.motion.clip).toLowerCase()}. Light: ${light ?? 'studio'}. Arrow keys turn the view, plus and minus zoom.`
  const turn = (event: KeyboardEvent) => {
    if (!session) return
    const around = { ArrowLeft: -0.14, ArrowRight: 0.14 }[event.key]
    const above = { ArrowUp: 0.12, ArrowDown: -0.12 }[event.key]
    const zoom = event.key === '+' || event.key === '=' ? -120 : event.key === '-' ? 120 : 0
    if (!around && !above && !zoom) return
    session.look(around ?? 0, above ?? 0, zoom)
    event.preventDefault()
  }
  return <div className={css.keys} role="application" aria-roledescription="3D view" aria-label={text} tabIndex={0} onKeyDown={turn} />
}

function Shots() {
  const session = useSession()
  const shot = useStudio((s) => s.shot)
  return (
    <div className={css.shots} role="group" aria-label="View">
      {SHOTS.map(({ id, label, icon }) => (
        <IconButton key={id} label={label} icon={icon} data-on={id === shot || undefined} onClick={() => session?.show(id)} />
      ))}
    </div>
  )
}

/** Longest side of the print on the stage, in pixels of the drawing. */
const PRINT = 320

/** The photo hangs beside the avatar as a small print: one tap puts the two on top of each other. */
function PhotoPrint() {
  const session = useSession()
  const photo = useAvatar((s) => s.scan?.photo)
  const draw = useCallback((canvas: HTMLCanvasElement | null) => {
    if (!canvas || !photo) return
    const full = document.createElement('canvas')
    full.width = photo.width
    full.height = photo.height
    full.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(photo.data), photo.width, photo.height), 0, 0)
    const k = Math.min(1, PRINT / Math.max(photo.width, photo.height))
    canvas.width = Math.round(photo.width * k)
    canvas.height = Math.round(photo.height * k)
    const g = canvas.getContext('2d')
    if (g) g.imageSmoothingQuality = 'high'
    g?.drawImage(full, 0, 0, canvas.width, canvas.height)
    // frees the full picture now instead of whenever the browser gets to it
    full.width = full.height = 0
  }, [photo])
  if (!photo) return null
  return (
    <button type="button" className={css.print} aria-label="Compare with the photo" title="Compare with the photo" onClick={() => session?.compare(true)}>
      <canvas ref={draw} aria-hidden />
      <span aria-hidden>Compare</span>
    </button>
  )
}

function Transport() {
  const session = useSession()
  const { clip, playing } = useAvatar((s) => s.spec.motion)
  const bar = useRef<HTMLInputElement>(null)
  const clock = useRef<HTMLSpanElement>(null)
  const held = useRef(false)
  const info = clipInfo(clip)

  // the needle moves sixty times a second, which is no business of React
  useEffect(() => {
    if (!session || !info) return
    return session.stage.onFrame(() => {
      const { performer } = session
      if (clock.current) clock.current.textContent = `${timeText(performer.time)} / ${timeText(performer.duration)}`
      if (bar.current && !held.current) bar.current.value = String(performer.duration ? performer.time / performer.duration : 0)
    })
  }, [session, info])

  return (
    <div className={css.transport} role="group" aria-label="Movement">
      <IconButton label={playing ? 'Pause' : 'Play'} icon={playing ? Pause : Play} kind="plain" onClick={() => patch('motion', { playing: !playing })} />
      {info && !info.loop && (
        <IconButton
          label="Play again from the start"
          icon={RotateCcw}
          onClick={() => {
            if (!playing) patch('motion', { playing: true })
            session?.replay()
          }}
        />
      )}
      <span className={css.clip}>{clipLabel(clip)}</span>
      {info && (
        <>
          <input
            ref={bar}
            className={css.scrub}
            type="range"
            min={0}
            max={1}
            step={0.001}
            defaultValue={0}
            aria-label="Moment of the movement"
            onPointerDown={() => (held.current = true)}
            onPointerUp={() => (held.current = false)}
            onPointerCancel={() => (held.current = false)}
            onBlur={() => (held.current = false)}
            onInput={(e) => session?.performer.seek(Number(e.currentTarget.value) * session.performer.duration)}
          />
          <span ref={clock} className={css.clock} />
        </>
      )}
    </div>
  )
}

const DOING: Record<Part, string> = {
  body: 'Shaping the body',
  skin: 'Loading the skin',
  outfit: 'Fitting the clothes',
  hair: 'Growing the hair',
  motion: 'Loading the movement',
  hands: 'Loading the hands',
}

/** Says what is still on its way, but only when it takes long enough to be noticed. */
function Working() {
  const parts = useStudio((s) => s.parts)
  const busy = PARTS.filter((p) => parts[p].state === 'busy')
  const failed = PARTS.flatMap((p) => {
    const part = parts[p]
    return part.state === 'failed' ? [{ part: p, message: part.message }] : []
  })
  const [late, setLate] = useState(false)
  const any = busy.length > 0
  useEffect(() => {
    if (!any) return
    const timer = setTimeout(() => setLate(true), 350)
    return () => {
      clearTimeout(timer)
      setLate(false)
    }
  }, [any])
  return (
    <div className={css.working}>
      <div role="status">{late && any && <span className={css.busy}><Spinner />{DOING[busy[0]]}</span>}</div>
      {failed.map(({ part, message }) => (
        <div key={part} role="alert">
          <Notice tone="warn" action={<IconButton label="Hide this message" icon={X} onClick={() => useStudio.getState().part(part, { state: 'ready' })} />}>
            {message}
          </Notice>
        </div>
      ))}
    </div>
  )
}

/** Short messages after something was done. */
function Said() {
  const message = useStudio((s) => s.message)
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => useStudio.setState({ message: null }), message.tone === 'warn' ? 9000 : 4500)
    return () => clearTimeout(timer)
  }, [message])
  return (
    <div className={css.said} role="status">
      {message && (
        <Notice key={message.id} tone={message.tone}>
          {message.text}
        </Notice>
      )}
    </div>
  )
}
