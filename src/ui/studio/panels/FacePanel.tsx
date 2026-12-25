import { useState } from 'react'
import type { Expression } from '@/body/BodyModel'
import type { FaceUnit, SliderGroup } from '@/body/sliders'
import { patch, useAvatar } from '@/avatar/store'
import { EXPRESSIONS, UNIT_GROUPS, unitLabel } from '@/studio/expressions'
import { Chips, Disclosure, Section, Segmented, TapeSlider, Toggle } from '@/ui/kit'
import { ShapeSliders } from './BodyPanel'
import { fromPercent, PanelHead, percent, Tape } from './common'
import css from './panels.module.css'

const REGIONS: { value: SliderGroup; label: string }[] = [
  { value: 'head', label: 'Head' },
  { value: 'forehead', label: 'Forehead' },
  { value: 'brows', label: 'Brows' },
  { value: 'eyes', label: 'Eyes' },
  { value: 'nose', label: 'Nose' },
  { value: 'cheeks', label: 'Cheeks' },
  { value: 'mouth', label: 'Mouth' },
  { value: 'chin', label: 'Chin and jaw' },
  { value: 'ears', label: 'Ears' },
]
let lastRegion: SliderGroup = 'head'

const matches = (a: Expression, b: Expression) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<FaceUnit>
  return [...keys].every((k) => Math.abs((a[k] ?? 0) - (b[k] ?? 0)) < 0.005)
}

export function FacePanel() {
  const [region, setRegion] = useState(lastRegion)
  const expression = useAvatar((s) => s.spec.face.expression)
  const gaze = useAvatar((s) => s.spec.face.gaze)
  const blink = useAvatar((s) => s.spec.face.blink)
  const hasPhoto = useAvatar((s) => s.scan !== null)
  const current = EXPRESSIONS.find((e) => matches(e.units, expression))?.id
  return (
    <>
      <PanelHead title="Face" sections={['face']} shape="face" />
      <Section title="Expression">
        <div className={css.words} role="group" aria-label="Expression">
          {EXPRESSIONS.map((e) => (
            <button key={e.id} type="button" className={css.word} aria-pressed={e.id === current} onClick={() => patch('face', { expression: e.units }, true, `expression ${e.id}`)}>
              {e.label}
            </button>
          ))}
        </div>
        {hasPhoto && <Tape section="face" name="photo" label="Expression of the photo" hint="How much of the look on your face in the photo is kept." />}
        <Disclosure title="Fine control">
          {UNIT_GROUPS.map((g) => (
            <div key={g.label} className={css.units52}>
              <h4>{g.label}</h4>
              {g.units.map((u) => (
                <Unit key={u} unit={u} />
              ))}
            </div>
          ))}
        </Disclosure>
      </Section>
      <Section title="Gaze">
        <Segmented
          label="Looks"
          value={gaze}
          options={[{ value: 'camera', label: 'At you' }, { value: 'ahead', label: 'Ahead' }, ...(hasPhoto ? [{ value: 'photo' as const, label: 'As in the photo' }] : [])]}
          onChange={(v) => patch('face', { gaze: v })}
        />
        <Toggle label="Blinks" checked={blink} onChange={(v) => patch('face', { blink: v })} />
      </Section>
      <Section title="Features">
        <Chips
          label="Part of the face"
          value={region}
          options={REGIONS}
          onChange={(r) => {
            lastRegion = r
            setRegion(r)
          }}
        />
        <ShapeSliders group={region} />
      </Section>
    </>
  )
}

function Unit({ unit }: { unit: FaceUnit }) {
  const value = useAvatar((s) => s.spec.face.expression[unit] ?? 0)
  return (
    <TapeSlider
      label={unitLabel(unit)}
      value={value}
      home={0}
      min={0}
      max={1}
      format={percent}
      parse={fromPercent}
      onChange={(v, done) =>
        useAvatar.getState().edit(`face.${unit}`, ({ face }) => {
          const expression = { ...face.expression, [unit]: v }
          if (v === 0) delete expression[unit]
          return { face: { ...face, expression } }
        }, done)
      }
    />
  )
}
