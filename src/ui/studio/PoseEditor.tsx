import { Check } from 'lucide-react'
import { useEffect, useMemo, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import type { Handle } from '@/motion'
import { copySide, mirrorPose, PoseHandles, relax, stopPosing } from '@/studio/posing'
import { Button } from '@/ui/kit'
import css from './stage.module.css'
import { useSession } from './session'

const NUDGE: Record<string, [number, number]> = { ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, -6], ArrowDown: [0, 6] }

/** Handles on the joints. Drag them, or choose one with Tab and move it with the arrow keys. */
export function PoseEditor() {
  const session = useSession()
  const tools = useMemo(() => session && new PoseHandles(session), [session])
  const layer = useRef<HTMLDivElement>(null)
  const held = useRef<{ handle: Handle; dx: number; dy: number } | null>(null)

  useEffect(() => {
    if (!session || !tools) return
    const at = { x: 0, y: 0 }
    return session.stage.onFrame(() => {
      tools.handles.forEach((handle, i) => {
        const dot = layer.current?.children[i]
        if (!(dot instanceof HTMLElement)) return
        dot.hidden = !tools.place(handle, at)
        dot.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`
      })
    })
  }, [session, tools])

  if (!session || !tools) return null

  const local = (event: PointerEvent) => {
    const box = session.stage.canvas.getBoundingClientRect()
    return { x: event.clientX - box.left, y: event.clientY - box.top }
  }
  const down = (handle: Handle) => (event: PointerEvent<HTMLButtonElement>) => {
    const at = { x: 0, y: 0 }
    if (!tools.place(handle, at)) return
    const p = local(event)
    event.currentTarget.setPointerCapture(event.pointerId)
    held.current = { handle, dx: at.x - p.x, dy: at.y - p.y }
  }
  const move = (done: boolean) => (event: PointerEvent) => {
    const grip = held.current
    if (!grip) return
    const p = local(event)
    tools.drag(grip.handle, p.x + grip.dx, p.y + grip.dy, done)
    if (done) held.current = null
  }
  const press = (handle: Handle) => (event: KeyboardEvent) => {
    const step = NUDGE[event.key]
    if (!step) return
    event.preventDefault()
    const far = event.shiftKey ? 4 : 1
    tools.nudge(handle, step[0] * far, step[1] * far)
  }

  return (
    <>
      <div ref={layer} className={css.handles} role="group" aria-label="Joints. Move the chosen one with the arrow keys.">
        {tools.handles.map((handle) => (
          <button
            key={handle.id}
            type="button"
            className={css.handle}
            data-kind={handle.kind}
            aria-label={handle.label}
            title={handle.label}
            onPointerDown={down(handle)}
            onPointerMove={move(false)}
            onPointerUp={move(true)}
            onPointerCancel={() => (held.current = null)}
            onKeyDown={press(handle)}
          >
            <span />
          </button>
        ))}
      </div>
      <div className={css.poseTools} role="group" aria-label="Pose">
        <Button kind="quiet" onClick={mirrorPose}>Mirror</Button>
        <Button kind="quiet" onClick={() => copySide('l')}>Left to right</Button>
        <Button kind="quiet" onClick={() => copySide('r')}>Right to left</Button>
        <Button kind="quiet" onClick={() => relax(session)}>Relax</Button>
        <Button kind="primary" icon={Check} onClick={stopPosing}>Done</Button>
      </div>
    </>
  )
}
