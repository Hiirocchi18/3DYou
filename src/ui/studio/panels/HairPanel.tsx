import { Trash2, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { patch, useAvatar } from '@/avatar/store'
import type { Hex } from '@/avatar/spec'
import { assetUrl } from '@/core/load'
import { HAIR_KINDS, HAIR_STYLES, type HairKind, type HairStyleInfo } from '@/hair'
import { convertHairMesh, hairToKeep, useRemovedHair } from '@/studio/hairMesh'
import { useStudio } from '@/studio/state'
import { HAIR_COLOURS } from '@/ui/colours'
import { Button, Cards, Chips, Disclosure, Section, Swatches, TapeProgress, Toggle, type CardItem } from '@/ui/kit'
import { useSession } from '../session'
import { PanelHead, Tape } from './common'
import { PhotoPiece } from './PhotoPiece'
import css from './panels.module.css'

const KINDS: Record<HairKind, string> = { straight: 'Straight', wavy: 'Wavy', curly: 'Curly', coily: 'Coily', braids: 'Braids', locs: 'Locs' }

type Filter = 'all' | 'short' | 'medium' | 'long'
let lastFilter: Filter = 'all'

const card = ({ id, label, color }: HairStyleInfo): CardItem<string> => ({ value: id, label, picture: <Lock thumbnail={`assets/previews/hair-${id}.webp`} color={color} /> })

/** The colour of the hair stands in for a picture that is missing or on its way. */
function Lock({ thumbnail, color }: { thumbnail: string; color: string }) {
  const [broken, setBroken] = useState(false)
  return (
    <span className={css.lock} style={broken ? { backgroundColor: color } : undefined}>
      {!broken && <img src={assetUrl(thumbnail)} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} />}
    </span>
  )
}

export function HairPanel() {
  const hair = useAvatar((s) => s.spec.hair)
  const scan = useAvatar((s) => s.scan)
  const strands = useAvatar((s) => s.hair)
  const removed = useRemovedHair((s) => s.ids)
  const [filter, setFilter] = useState(lastFilter)
  const styles = HAIR_STYLES.filter((s) => s.kind === 'hair' && (filter === 'all' || s.length === filter))
  const bald = hair.style === 'none'
  const items: CardItem<string>[] = [
    ...(scan?.hair ? [{ value: 'photo', label: 'From your photo', picture: <PhotoPiece part="hair" /> }] : []),
    ...Object.keys(hairToKeep(strands, hair.style, removed)).map((id) => ({ value: id, label: 'From your mesh', picture: <span className={css.photoCard}>Your mesh</span> })),
    { value: 'none', label: 'No hair', picture: <span className={css.noneCard} /> },
    ...styles.map(card),
  ]
  const beards = HAIR_STYLES.filter((s) => s.kind === 'beard')
  const brows = HAIR_STYLES.filter((s) => s.kind === 'brows')
  const natural = HAIR_STYLES.find((s) => s.id === hair.style)?.color
  return (
    <>
      <PanelHead title="Hair" sections={['hair']} />
      <Section title="Style">
        <Chips
          label="Length"
          value={filter}
          options={[{ value: 'all', label: 'All' }, { value: 'short', label: 'Short' }, { value: 'medium', label: 'Medium' }, { value: 'long', label: 'Long' }]}
          onChange={(f) => {
            lastFilter = f
            setFilter(f)
          }}
        />
        <Cards label="Hair style" quietLabel value={hair.style} items={items} onChange={(style) => patch('hair', { style }, true, `hair style ${style}`)} />
        <MeshHair />
      </Section>
      <Section
        title="Colour"
        action={
          hair.color && (scan?.hair || natural) ? (
            <Button kind="quiet" className={css.backTo} onClick={() => patch('hair', { color: null })}>
              {hair.style === 'photo' ? 'As in the photo' : 'Natural colour'}
            </Button>
          ) : undefined
        }
      >
        <Swatches label="Hair colour" quietLabel value={hair.color ?? ''} colours={HAIR_COLOURS} onChange={(hex, done) => patch('hair', { color: hex as Hex }, done)} />
        <Toggle label="Coloured tips" checked={hair.tips !== null} onChange={(on) => patch('hair', { tips: on ? '#c6a066' : null })} />
        {hair.tips && <Swatches label="Colour of the tips" quietLabel value={hair.tips} colours={HAIR_COLOURS} onChange={(hex, done) => patch('hair', { tips: hex as Hex }, done)} />}
        <Tape section="hair" name="highlights" label="Highlights" />
        <Tape section="hair" name="grey" label="Grey" />
        <Tape section="hair" name="shine" label="Shine" />
      </Section>
      {!bald && (
        <Section title="Cut and texture">
          {hair.style === 'photo' && (
            <Chips
              label="Kind of hair"
              value={hair.kind}
              options={[{ value: 'photo', label: 'As in the photo' }, ...HAIR_KINDS.map((kind) => ({ value: kind, label: KINDS[kind] }))]}
              onChange={(kind) => patch('hair', { kind }, true, `kind of hair ${kind}`)}
            />
          )}
          <Tape section="hair" name="length" label="Length" min={-1} ends={['shorter', 'longer']} />
          <Tape section="hair" name="volume" label="Volume" min={-1} ends={['flatter', 'fuller']} />
          <Tape section="hair" name="curl" label="Curl" min={-1} ends={['straighter', 'curlier']} />
          <Tape section="hair" name="frizz" label="Frizz" />
          <Tape section="hair" name="thickness" label="Strand thickness" min={-1} ends={['finer', 'thicker']} />
          <Toggle label="Moves with the body" checked={hair.physics} onChange={(physics) => patch('hair', { physics })} />
        </Section>
      )}
      <Section title="Beard">
        <Cards
          label="Beard"
          quietLabel
          size={84}
          value={hair.beard}
          items={[...(scan?.beard ? [{ value: 'photo', label: 'From your photo', picture: <PhotoPiece part="beard" /> }] : []), { value: 'none', label: 'No beard', picture: <span className={css.noneCard} /> }, ...beards.map(card)]}
          onChange={(beard) => patch('hair', { beard }, true, `beard ${beard}`)}
        />
      </Section>
      <Section title="Brows">
        <Cards
          label="Brows"
          quietLabel
          size={84}
          value={hair.brows}
          items={[{ value: 'photo', label: scan ? 'From your photo' : 'Of the skin', picture: scan ? <PhotoPiece part="brows" /> : <span className={css.photoCard}>As painted</span> }, ...brows.map(card)]}
          onChange={(b) => patch('hair', { brows: b }, true, `brows ${b}`)}
        />
      </Section>
    </>
  )
}

/** Mesh2Hair: a hair mesh from another program becomes strands that can be combed, coloured and moved. */
function MeshHair() {
  const session = useSession()
  const input = useRef<HTMLInputElement>(null)
  const running = useRef<AbortController | null>(null)
  const [share, setShare] = useState<number | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const removed = useRemovedHair((s) => s.ids)
  const own = useAvatar((s) => Object.keys(hairToKeep(s.hair, s.spec.hair.style, removed)).length)

  const convert = async (file: File) => {
    if (!session) return
    const abort = new AbortController()
    running.current = abort
    setProblem(null)
    setShare(0)
    try {
      const strands = await convertHairMesh(file, session.model, { onProgress: setShare, signal: abort.signal })
      const id = `mesh:${Date.now().toString(36)}`
      const store = useAvatar.getState()
      store.addHair(id, strands)
      patch('hair', { style: id, color: null }, true, `hair style ${id}`)
      useStudio.getState().say(`${strands.count.toLocaleString()} strands made from your mesh.`, 'ok')
    } catch (error) {
      if (!abort.signal.aborted) setProblem(error instanceof Error ? error.message : 'This mesh could not be turned into strands.')
    } finally {
      setShare(null)
    }
  }

  return (
    <Disclosure title="Turn a hair mesh into strands">
      <p className={css.note}>Bring hair you made elsewhere as a GLB or OBJ file. Mesh2Hair reads its strips or its solid shape and grows strands from it. The file must hold only the hair: a head in it would grow hair too.</p>
      {share === null ? (
        <Button icon={Upload} disabled={!session} onClick={() => input.current?.click()}>
          Choose a hair mesh
        </Button>
      ) : (
        <>
          <TapeProgress value={share} label="Turning the mesh into strands" />
          <Button kind="quiet" onClick={() => running.current?.abort()}>
            Stop
          </Button>
        </>
      )}
      {problem && <p className={css.problem} role="alert">{problem}</p>}
      {own > 0 && (
        <Button kind="quiet" icon={Trash2} onClick={() => {
          const { hair, spec, home } = useAvatar.getState()
          if (hair[spec.hair.style]) patch('hair', { style: home.hair.style.startsWith('mesh:') ? 'none' : home.hair.style })
          useRemovedHair.setState({ ids: new Set(Object.keys(hair)) })
        }}>
          Remove hair from meshes
        </Button>
      )}
      <input
        ref={input}
        type="file"
        accept=".glb,.obj"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void convert(file)
        }}
      />
    </Disclosure>
  )
}
