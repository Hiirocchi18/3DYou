import { patch, useAvatar } from '@/avatar/store'
import { BACKDROPS, LIGHTS } from '@/render'
import { Section, TapeSlider } from '@/ui/kit'
import { PanelHead, Tape } from './common'
import css from './panels.module.css'

const DEGREES = 180 / Math.PI

export function ScenePanel() {
  const scene = useAvatar((s) => s.spec.scene)
  const home = useAvatar((s) => s.home.scene)
  const hasPhoto = useAvatar((s) => s.scan !== null)
  const own = scene.backdrop.startsWith('#')
  const light = (id: string) => patch('scene', { light: id }, true, `light ${id}`)
  return (
    <>
      <PanelHead title="Scene" sections={['scene']} />
      <Section title="Light">
        <div className={css.lamps} role="group" aria-label="Light">
          {LIGHTS.filter((l) => l.id !== 'photo' || hasPhoto).map((l) => (
            <button key={l.id} type="button" className={css.lamp} aria-pressed={l.id === scene.light} onClick={() => light(l.id)}>
              <span style={{ background: `radial-gradient(circle at 68% 26%, ${l.swatch[0]}, ${l.swatch[1]} 78%)` }} />
              {l.label}
            </button>
          ))}
        </div>
        <TapeSlider label="Turn the light" value={scene.turn} home={home.turn} min={-Math.PI} max={Math.PI} step={Math.PI / 180} unit="°" format={(v) => String(Math.round(v * DEGREES))} parse={(t) => Number.parseFloat(t) / DEGREES} onChange={(v, done) => patch('scene', { turn: v }, done)} />
        <TapeSlider label="Exposure" value={scene.exposure} home={home.exposure} min={-2} max={2} step={0.05} ends={['darker', 'brighter']} format={(v) => v.toFixed(1)} onChange={(v, done) => patch('scene', { exposure: v }, done)} />
      </Section>
      <Section title="Backdrop">
        <div className={css.walls} role="group" aria-label="Backdrop">
          {BACKDROPS.map((b) => (
            <button
              key={b.id}
              type="button"
              className={css.wall}
              data-none={b.color === null || undefined}
              aria-pressed={b.id === scene.backdrop}
              onClick={() => patch('scene', { backdrop: b.id }, true, `backdrop ${b.id}`)}
            >
              <span style={b.color ? { background: wall(b.color, b.low, b.lights) } : undefined} />
              {b.label}
            </button>
          ))}
          <label className={css.wall} data-on={own || undefined}>
            <span style={{ background: own ? scene.backdrop : 'conic-gradient(#e5432d, #ffd533, #2f9e62, #2c7fd1, #8a55c9, #e5432d)' }} />
            Own colour
            <input type="color" value={own ? scene.backdrop : '#c9dff2'} onChange={(e) => patch('scene', { backdrop: e.target.value }, false)} onBlur={(e) => own && patch('scene', { backdrop: e.target.value }, true)} />
          </label>
        </div>
      </Section>
      <Section title="Lens">
        <Tape section="scene" name="depth" label="Backdrop blur" />
        <Tape section="scene" name="vignette" label="Dark corners" />
        <Tape section="scene" name="grain" label="Film grain" />
      </Section>
    </>
  )
}

const wall = (color: string, low?: string, lights?: string[]) =>
  [...(lights ?? []).map((l, i) => `radial-gradient(circle at ${22 + i * 28}% ${34 + (i % 2) * 22}%, ${l}cc 0 9%, transparent 11%)`), `linear-gradient(${color} 40%, ${low ?? color})`].join(', ')
