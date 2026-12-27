import { useState } from 'react'
import { useAvatar } from '@/avatar/store'
import type { Macros } from '@/body/macro'
import { SLIDERS, type ShapeSlider, type SliderGroup } from '@/body/sliders'
import type { ScanNote } from '@/avatar/types'
import { isCoat } from '@/studio/coat'
import { changeSettings, useSettings } from '@/studio/settings'
import { useStudio } from '@/studio/state'
import { feetAndInches, heightText, lengthText, readHeight } from '@/ui/format'
import { Chips, Notice, Section, Segmented, TapeSlider } from '@/ui/kit'
import { barefoot, lent, notesOf } from '../garments'
import { useSession } from '../session'
import { fromPercent, PanelHead, percent } from './common'
import css from './panels.module.css'

const REGIONS = [
  { value: 'build', label: 'Build' },
  { value: 'torso', label: 'Torso' },
  { value: 'arms', label: 'Arms' },
  { value: 'legs', label: 'Legs and feet' },
  { value: 'hands', label: 'Hands' },
  { value: 'neck', label: 'Neck' },
] as const
type Region = (typeof REGIONS)[number]['value']
let lastRegion: Region = 'build'

type NumberMacro = Exclude<keyof Macros, 'base'>
const BUILD: { id: NumberMacro; label: string; min?: number; ends: [string, string] }[] = [
  { id: 'weight', label: 'Weight', ends: ['lighter', 'heavier'] },
  { id: 'muscle', label: 'Muscle', ends: ['softer', 'firmer'] },
  { id: 'frame', label: 'Frame', ends: ['wider hips', 'wider shoulders'] },
  { id: 'proportions', label: 'Proportions', ends: ['compact', 'long-limbed'] },
  { id: 'age', label: 'Softening with age', min: 0.5, ends: ['none', 'pronounced'] },
]
const CHEST: typeof BUILD = [
  { id: 'bust', label: 'Bust', ends: ['smaller', 'fuller'] },
  { id: 'firmness', label: 'Bust height', ends: ['lower', 'higher'] },
]

export function BodyPanel() {
  const [region, setRegion] = useState(lastRegion)
  const weight = useAvatar((s) => s.spec.body.macros.weight)
  const hasPhoto = useAvatar((s) => s.scan !== null)
  return (
    <>
      <PanelHead title="Body" sections={['likeness']} shape="body" stretch={78 + weight * 68} />
      <Remarks />
      <Tapes />
      <Section title="Shape">
        <Chips
          label="Part of the body"
          value={region}
          options={[...REGIONS]}
          onChange={(r) => {
            lastRegion = r
            setRegion(r)
          }}
        />
        {region === 'build' && (
          <>
            <Height />
            {BUILD.map((m) => (
              <Macro key={m.id} {...m} />
            ))}
            {hasPhoto && <Likeness />}
          </>
        )}
        {region === 'torso' && CHEST.map((m) => <Macro key={m.id} {...m} />)}
        {region !== 'build' && <ShapeSliders group={region} />}
      </Section>
    </>
  )
}

/** Where 0 to 1 is centred on the average, people read -100 to 100. */
function Macro({ id, label, min = 0, ends }: (typeof BUILD)[number]) {
  const value = useAvatar((s) => s.spec.body.macros[id])
  const home = useAvatar((s) => s.home.body.macros[id])
  const show = (v: number) => String(Math.round((min ? v - min : v - 0.5) * 200))
  return (
    <TapeSlider
      label={label}
      value={value}
      home={home}
      min={min}
      max={1}
      ends={ends}
      format={show}
      parse={(text) => Number.parseFloat(text) / 200 + (min || 0.5)}
      onChange={(v, done) => useAvatar.getState().edit(`body.${id}`, ({ body }) => ({ body: { ...body, macros: { ...body.macros, [id]: v } } }), done)}
    />
  )
}

function Height() {
  const session = useSession()
  const units = useSettings((s) => s.units)
  const height = useStudio((s) => s.measurements?.height)
  const value = Math.min(2.2, Math.max(1.3, height ?? 1.68))
  return (
    <TapeSlider
      label="Height"
      value={value}
      min={1.3}
      max={2.2}
      step={0.005}
      unit={units === 'metric' ? 'cm' : undefined}
      format={(v) => (units === 'metric' ? String(Math.round(v * 100)) : `${feetAndInches(v).feet}′${feetAndInches(v).inches}″`)}
      parse={(text) => readHeight(text, units) ?? Number.NaN}
      disabled={!session}
      onChange={(v, done) => session && useAvatar.getState().edit('body.height', ({ body }) => ({ body: session.withHeight(body, v) }), done)}
    />
  )
}

function Likeness() {
  const value = useAvatar((s) => s.spec.likeness)
  return (
    <TapeSlider
      label="Likeness"
      value={value}
      home={1}
      min={0}
      max={1}
      format={percent}
      parse={fromPercent}
      hint="How much of the fine shape measured in the photo is kept."
      onChange={(v, done) => useAvatar.getState().edit('likeness', () => ({ likeness: v }), done)}
    />
  )
}

export function ShapeSliders({ group }: { group: SliderGroup }) {
  return SLIDERS.filter((s) => s.group === group).map((s) => <Shape key={s.id} slider={s} />)
}

function Shape({ slider: { id, label, neg, ends } }: { slider: ShapeSlider }) {
  const value = useAvatar((s) => s.spec.body.details[id] ?? 0)
  const home = useAvatar((s) => s.home.body.details[id] ?? 0)
  return (
    <TapeSlider
      label={label}
      value={value}
      home={home}
      min={neg ? -1 : 0}
      max={1}
      ends={ends}
      format={percent}
      parse={fromPercent}
      onChange={(v, done) =>
        useAvatar.getState().edit(`body.${id}`, ({ body }) => {
          const details = { ...body.details, [id]: v }
          if (v === 0) delete details[id]
          return { body: { ...body, details } }
        }, done)
      }
    />
  )
}

/** Live measurements, taken from the mesh. */
function Tapes() {
  const m = useStudio((s) => s.measurements)
  const units = useSettings((s) => s.units)
  const rows: [string, string][] = m
    ? [['Height', heightText(m.height, units)], ['Chest', lengthText(m.chest, units)], ['Waist', lengthText(m.waist, units)], ['Hips', lengthText(m.hips, units)], ['Inside leg', lengthText(m.insideLeg, units)], ['Shoulders', lengthText(m.shoulders, units)]]
    : []
  return (
    <Section title="Measurements" action={<div className={css.units}><Segmented label="Units" quietLabel value={units} options={[{ value: 'metric', label: 'cm' }, { value: 'imperial', label: 'ft, in' }]} onChange={(v) => changeSettings({ units: v })} /></div>}>
      <dl className={css.measures}>
        {rows.map(([name, text]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </Section>
  )
}

const REMARKS: Record<ScanNote | 'shoes-guessed', string> = {
  'feet-hidden': 'Your feet are outside the photo, so your legs are an estimate.',
  'legs-hidden': 'Your legs are hidden in the photo, so their shape is an estimate.',
  'hands-hidden': 'Your hands are hidden in the photo, so their shape is an estimate.',
  'face-small': 'Your face is small in the photo. A close-up gives a better likeness.',
  'face-hidden': 'Your face is hidden in the photo, so it is an estimate.',
  'side-view': 'You stand sideways in the photo. The far side is an estimate.',
  'back-view': 'The photo shows you from behind, so the face is an estimate.',
  'low-resolution': 'The photo is small, so fine details are missing.',
  hat: 'Your hat hides part of your hair, so the rest is an estimate. Other styles are under Hair.',
  mask: 'A mask hides part of your face, so that part is an estimate.',
  'dark-glasses': 'Dark glasses hide your eyes, so their colour is a guess. You can choose yours under Finish.',
  'shoes-guessed': 'Your shoes are hard to make out in the photo, so their shape is an estimate. Other shoes are under Outfit.',
  'close-up-unused': 'The close-up could not be matched to your face. Look straight at the camera, with nothing in front of your face.',
}
let dismissed = ''

function Remarks() {
  const scan = useAvatar((s) => s.scan)
  const [, refresh] = useState(0)
  const missing = useAvatar((s) => s.scan !== null && barefoot(s.home.outfit, s.scan))
  const home = useAvatar((s) => s.home.outfit)
  const extra = lent(home, scan)
  const coated = scan?.garments.some(isCoat)
  const notes = scan ? notesOf(scan) : []
  if (!scan || !(notes.length || missing || extra.length || coated) || dismissed === scan.id) return null
  return (
    <div className={css.remarkBox}>
    <Notice
      action={
        <button
          type="button"
          className={css.link}
          onClick={() => {
            dismissed = scan.id
            refresh((n) => n + 1)
          }}
        >
          Hide
        </button>
      }
    >
      <ul className={css.remarks}>
        {notes.map((note) => (
          <li key={note}>{REMARKS[note]}</li>
        ))}
        {coated && <li>Your coat or jacket hides your figure in the photo, so the measurements are an estimate. You can correct them below.</li>}
        {extra.length > 0 && <li>Not from your photo: {extra.map((label) => label.toLowerCase()).join(', ')}. Choose others under Outfit.</li>}
        {missing && <li>No shoes could be taken from the photo, so the avatar is barefoot. You find some under Outfit.</li>}
      </ul>
    </Notice>
    </div>
  )
}
