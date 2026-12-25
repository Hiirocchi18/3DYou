import { Move3d, X } from 'lucide-react'
import { useState } from 'react'
import { patch, useAvatar } from '@/avatar/store'
import type { Side } from '@/body/skeleton'
import { assetUrl } from '@/core/load'
import { CLIP_GROUPS, CLIPS, HAND_CLIPS, HAND_GROUPS, POSES } from '@/motion'
import { startPosing, stopPosing } from '@/studio/posing'
import { useStudio } from '@/studio/state'
import { Button, Chips, Section, Segmented, Strip, TapeSlider, Toggle } from '@/ui/kit'
import { useSession } from '../session'
import { PanelHead, Tape } from './common'
import css from './panels.module.css'

type View = 'clips' | 'poses' | 'hands'
let last: { view: View; clips: (typeof CLIP_GROUPS)[number]; hands: (typeof HAND_GROUPS)[number]; side: Side | 'both' } = { view: 'clips', clips: 'Standing', hands: 'Signals', side: 'r' }

export function MovePanel() {
  const [view, setView] = useState(last)
  const show = (change: Partial<typeof last>) => {
    last = { ...last, ...change }
    setView(last)
  }
  return (
    <>
      <PanelHead title="Move" sections={['motion']} />
      <div className={css.first}>
        <Segmented label="Kind of movement" quietLabel value={view.view} options={[{ value: 'clips', label: 'Clips' }, { value: 'poses', label: 'Poses' }, { value: 'hands', label: 'Hands' }]} onChange={(v) => show({ view: v })} />
      </div>
      {view.view === 'clips' && <Clips group={view.clips} onGroup={(clips) => show({ clips })} />}
      {view.view === 'poses' && <Poses />}
      {view.view === 'hands' && <Hands group={view.hands} side={view.side} onGroup={(hands) => show({ hands })} onSide={(side) => show({ side })} />}
      <Pace />
    </>
  )
}

const play = (clip: string) => {
  stopPosing()
  const { motion } = useAvatar.getState().spec
  useAvatar.getState().edit(`clip ${clip}`, () => ({ motion: { ...motion, clip, playing: true, adjust: {} } }))
}

function Tile({ id, label, picture, on, onClick }: { id: string; label: string; picture: string; on: boolean; onClick: () => void }) {
  return (
    <button type="button" className={css.tile} aria-pressed={on} onClick={onClick} data-id={id}>
      <Strip src={assetUrl(`assets/previews/${picture}.webp`)} frames={picture.startsWith('pose') ? 1 : 6} />
      <span>{label}</span>
    </button>
  )
}

function Clips({ group, onGroup }: { group: (typeof CLIP_GROUPS)[number]; onGroup: (group: (typeof CLIP_GROUPS)[number]) => void }) {
  const session = useSession()
  const clip = useAvatar((s) => s.spec.motion.clip)
  return (
    <Section title="Clips">
      <Chips label="Group" value={group} options={CLIP_GROUPS.map((g) => ({ value: g, label: g }))} onChange={onGroup} />
      <div className={css.tiles} role="group" aria-label={group}>
        {CLIPS.filter((c) => c.group === group).map((c) => (
          <Tile key={c.id} id={c.id} label={c.label} picture={`clip-${c.id}`} on={c.id === clip} onClick={() => (c.id === clip ? session?.replay() : play(c.id))} />
        ))}
      </div>
    </Section>
  )
}

function Poses() {
  const session = useSession()
  const clip = useAvatar((s) => s.spec.motion.clip)
  const hasPhoto = useAvatar((s) => s.scan !== null)
  const posing = useStudio((s) => s.posing)
  return (
    <Section title="Poses">
      <div className={css.posing}>
        <p>{posing ? 'Drag the points on the stage, or choose one with the Tab key and use the arrow keys.' : 'Stop wherever you like, then drag hands, feet, elbows, knees, hips and head into place.'}</p>
        <Button kind={posing ? 'plain' : 'primary'} icon={posing ? X : Move3d} disabled={!session} onClick={() => (posing ? stopPosing() : session && startPosing(session))}>
          {posing ? 'Stop posing' : clip === 'pose' ? 'Go on posing' : 'Pose by hand'}
        </Button>
      </div>
      {hasPhoto && (
        <Button aria-pressed={clip === 'photo'} className={css.toggleButton} onClick={() => play('photo')}>
          Pose of the photo
        </Button>
      )}
      <div className={css.tiles} role="group" aria-label="Poses">
        {POSES.map((p) => (
          <Tile key={p.id} id={p.id} label={p.label} picture={p.id} on={p.id === clip} onClick={() => play(p.id)} />
        ))}
      </div>
    </Section>
  )
}

const SIDE_NAMES = { l: 'Left hand', r: 'Right hand' } as const

function Hands({ group, side, onGroup, onSide }: { group: (typeof HAND_GROUPS)[number]; side: Side | 'both'; onGroup: (group: (typeof HAND_GROUPS)[number]) => void; onSide: (side: Side | 'both') => void }) {
  const session = useSession()
  const hands = useAvatar((s) => s.spec.motion.hands)
  const sides: Side[] = side === 'both' ? ['l', 'r'] : [side]
  const give = (id: string | null, to: Side[]) => patch('motion', { hands: { ...hands, ...Object.fromEntries(to.map((s) => [s, id])) } }, true, `hands ${to.join()} ${id}`)
  return (
    <Section title="Hands">
      <Segmented label="Which hand" value={side} options={[{ value: 'l', label: 'Left' }, { value: 'r', label: 'Right' }, { value: 'both', label: 'Both' }]} onChange={onSide} />
      {(['l', 'r'] as const).map(
        (s) =>
          hands[s] && (
            <div key={s} className={css.handNow}>
              <span>
                {SIDE_NAMES[s]}: <b>{HAND_CLIPS.find((c) => c.id === hands[s])?.label}</b>
              </span>
              <Button kind="quiet" onClick={() => give(null, [s])}>
                Let go
              </Button>
            </div>
          ),
      )}
      <Chips label="Group" value={group} options={HAND_GROUPS.map((g) => ({ value: g, label: g }))} onChange={onGroup} />
      <div className={css.tiles} role="group" aria-label={group}>
        {HAND_CLIPS.filter((c) => c.group === group).map((c) => (
          <Tile
            key={c.id}
            id={c.id}
            label={c.label}
            picture={`hand-${c.id}`}
            on={sides.every((s) => hands[s] === c.id)}
            onClick={() => {
              give(c.id, sides)
              session?.showHand(side)
            }}
          />
        ))}
      </div>
      <p className={css.note}>Hand movements by Handcraft (Kevin Ngo), fitted to the hands of your avatar.</p>
    </Section>
  )
}

function Pace() {
  const { physics, speed } = useAvatar((s) => s.spec.motion)
  const homeSpeed = useAvatar((s) => s.home.motion.speed)
  return (
    <Section title="Pace and life">
      <TapeSlider label="Speed" value={speed} home={homeSpeed} min={0.1} max={2} step={0.05} unit="×" onChange={(v, done) => patch('motion', { speed: v }, done)} />
      <Tape section="motion" name="breathing" label="Breathing" hint="Also how much the avatar shifts and sways." />
      <Toggle label="Cloth and hair move" checked={physics} onChange={(v) => patch('motion', { physics: v })} />
    </Section>
  )
}
