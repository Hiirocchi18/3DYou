import { useEffect, useState } from 'react'
import { patch, useAvatar } from '@/avatar/store'
import type { Hex, MakeupSpec } from '@/avatar/spec'
import { applyLook, LOOKS, wearsLook } from '@/studio/looks'
import { loadSkins, type SkinInfo } from '@/render'
import { EYE_COLOURS, LINER_COLOURS, LIP_COLOURS, SHADOW_COLOURS } from '@/ui/colours'
import { Button, Disclosure, Section, Swatches, TapeSlider, Toggle } from '@/ui/kit'
import { fromPercent, PanelHead, percent, Tape } from './common'
import css from './panels.module.css'

export function FinishPanel() {
  const spec = useAvatar((s) => s.spec)
  const home = useAvatar((s) => s.home)
  const hasPhoto = useAvatar((s) => s.scan !== null)
  const { eyes, makeup } = spec
  return (
    <>
      <PanelHead title="Finish" sections={['skin', 'eyes', 'makeup']} />
      <Section title="One-tap looks">
        <div className={css.looks} role="group" aria-label="Looks">
          {LOOKS.map((look) => (
            <button key={look.id} type="button" className={css.look} aria-pressed={wearsLook(look, spec, home)} onClick={() => useAvatar.getState().edit(`look ${look.id}`, applyLook(look, home))}>
              <b>{look.label}</b>
              <span>{look.hint}</span>
            </button>
          ))}
        </div>
      </Section>
      <Section title="Skin">
        <Skins />
        <Tape section="skin" name="lightness" label="Tone" min={-1} ends={['deeper', 'lighter']} hint={hasPhoto && spec.skin.source === 'photo' ? 'A photo can only guess how light your skin is. Set it here if it guessed wrong.' : undefined} />
        <Tape section="skin" name="warmth" label="Warmth" min={-1} ends={['cooler', 'warmer']} />
        <Tape section="skin" name="saturation" label="Colour strength" min={-1} />
        <Tape section="skin" name="smooth" label="Smoothing" hint="0 keeps every pore and mark." />
        <Tape section="skin" name="shine" label="Shine" ends={['matte', 'dewy']} />
        <Tape section="skin" name="relief" label="Pores and fine lines" max={2} />
        <Tape section="skin" name="blush" label="Blush" />
        <Tape section="skin" name="freckles" label="Freckles" />
      </Section>
      <Section title="Eyes">
        <Swatches label="Eye colour" value={eyes.color ?? ''} colours={EYE_COLOURS} onChange={(hex, done) => patch('eyes', { color: hex as Hex }, done)} />
        {eyes.color && (
          <Button kind="quiet" className={css.start} onClick={() => patch('eyes', { color: null })}>
            {hasPhoto ? 'Colour of the photo' : 'Colour of the skin set'}
          </Button>
        )}
        <Tape section="eyes" name="brightness" label="Brightness" />
        <Tape section="eyes" name="pupil" label="Pupils" ends={['small', 'wide']} />
        <Tape section="eyes" name="catchlight" label="Sparkle" hint="Light mirrored in the eyes." />
      </Section>
      <Section title="Make-up">
        <Paint part="lips" title="Lips" amount={makeup.lips.amount}>
          <Swatches label="Lip colour" quietLabel value={makeup.lips.color} colours={LIP_COLOURS} onChange={(hex, done) => paint('lips', { color: hex as Hex, ...(makeup.lips.amount ? {} : { amount: 0.6 }) }, done)} />
          <Amount part="lips" field="amount" label="Strength" />
          <Amount part="lips" field="gloss" label="Gloss" />
        </Paint>
        <Paint part="shadow" title="Eye shadow" amount={makeup.shadow.amount}>
          <Swatches label="Shadow colour" quietLabel value={makeup.shadow.color} colours={SHADOW_COLOURS} onChange={(hex, done) => paint('shadow', { color: hex as Hex, ...(makeup.shadow.amount ? {} : { amount: 0.5 }) }, done)} />
          <Amount part="shadow" field="amount" label="Strength" />
        </Paint>
        <Paint part="liner" title="Eyeliner" amount={makeup.liner.amount}>
          <Swatches label="Liner colour" quietLabel value={makeup.liner.color} colours={LINER_COLOURS} onChange={(hex, done) => paint('liner', { color: hex as Hex, ...(makeup.liner.amount ? {} : { amount: 0.7 }) }, done)} />
          <Amount part="liner" field="amount" label="Strength" />
        </Paint>
        <Paint part="brows" title="Brow pencil" amount={makeup.brows.amount}>
          <Toggle label="A colour of its own" checked={makeup.brows.color !== null} onChange={(on) => paint('brows', { color: on ? '#4a2c1c' : null })} />
          {makeup.brows.color && <Swatches label="Brow colour" quietLabel value={makeup.brows.color} colours={LINER_COLOURS} onChange={(hex, done) => paint('brows', { color: hex as Hex }, done)} />}
          <Amount part="brows" field="amount" label="Strength" />
        </Paint>
        <Lashes />
      </Section>
    </>
  )
}

type Painted = 'lips' | 'shadow' | 'liner' | 'brows'
const paint = <P extends Painted>(part: P, values: Partial<MakeupSpec[P]>, done = true) =>
  useAvatar.getState().edit(`makeup ${part} ${Object.keys(values).join()}`, ({ makeup }) => ({ makeup: { ...makeup, [part]: { ...makeup[part], ...values } } }), done)

function Paint({ title, amount, children }: { part: Painted; title: string; amount: number; children: React.ReactNode }) {
  return (
    <Disclosure title={amount > 0 ? `${title}, on` : title}>
      {children}
    </Disclosure>
  )
}

function Amount({ part, field, label }: { part: Painted; field: 'amount' | 'gloss'; label: string }) {
  const read = (m: MakeupSpec) => (part === 'lips' ? m.lips[field] : m[part].amount)
  const value = useAvatar((s) => read(s.spec.makeup))
  const home = useAvatar((s) => read(s.home.makeup))
  return <TapeSlider label={label} value={value} home={home} min={0} max={1} format={percent} parse={fromPercent} onChange={(v, done) => paint(part, { [field]: v }, done)} />
}

function Lashes() {
  const value = useAvatar((s) => s.spec.makeup.lashes)
  const home = useAvatar((s) => s.home.makeup.lashes)
  return <TapeSlider label="Lashes" value={value} home={home} min={0} max={1} ends={['fine', 'full']} format={percent} parse={fromPercent} onChange={(v, done) => patch('makeup', { lashes: v }, done)} />
}

function Skins() {
  const source = useAvatar((s) => s.spec.skin.source)
  const scan = useAvatar((s) => s.scan)
  const [skins, setSkins] = useState<SkinInfo[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let here = true
    loadSkins().then((list) => here && setSkins(list), () => here && setFailed(true))
    return () => {
      here = false
    }
  }, [])
  if (failed) return <p className={css.problem} role="alert">The skins could not be loaded. Check your connection and open this tab again.</p>
  if (!skins) return <p className={css.note}>Loading the skins</p>
  const choose = (id: string) => patch('skin', { source: id }, true, `skin ${id}`)
  return (
    <div className={css.skins} role="group" aria-label="Skin">
      {scan && (
        <button type="button" className={css.skinPhoto} aria-pressed={source === 'photo'} onClick={() => choose('photo')}>
          From your photo
        </button>
      )}
      <div className={css.skinRow}>
        {skins.map((s) => (
          <button key={s.id} type="button" className={css.skin} style={{ background: s.color }} aria-label={s.label} title={s.label} aria-pressed={source === s.id} onClick={() => choose(s.id)} />
        ))}
      </div>
    </div>
  )
}
