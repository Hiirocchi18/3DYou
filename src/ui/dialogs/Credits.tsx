import { useState } from 'react'
import { Button, Dialog, Spinner } from '@/ui/kit'
import css from './dialogs.module.css'

interface Credit {
  name: string
  what: string
  licence: string
  by: string
}

const PROJECTS: Credit[] = [
  { name: 'humanoit', what: 'Clothing and hair methods behind the wardrobe and the combed styles. Its code only, none of its artwork.', licence: 'MIT', by: 'Avetis Zakharyan and Humanoit contributors, 2026' },
  { name: 'charbaby', what: 'Methods for skin, faces and rigs of digital people.', licence: 'MIT', by: 'charbaby contributors, 2026' },
  { name: 'mesh-2-hair', what: 'Turns hair meshes into strands, and writes hair files for other programs.', licence: 'MIT', by: 'VibeGameEngine, 2026' },
  { name: 'handcraft', what: 'The 64 hand animations.', licence: 'MIT', by: 'Kevin Ngo, 2026' },
]
const SOURCES: Credit[] = [
  { name: 'MakeHuman', what: 'The base body with its shapes, skins, eyes, hair and clothes. Only the public domain data is used.', licence: 'CC0', by: 'MakeHuman community' },
  { name: 'Mesh2Motion', what: 'Body movements and poses.', licence: 'CC0', by: 'Mesh2Motion contributors' },
  { name: 'MediaPipe', what: 'Finds body, face and hands in the photo.', licence: 'Apache 2.0', by: 'Google' },
  { name: 'MODNet', what: 'Cuts the figure out of the photo.', licence: 'Apache 2.0', by: 'Zhanghan Ke and others' },
  { name: 'DAViD', what: 'Reads the relief of the surface at every pixel.', licence: 'MIT', by: 'Microsoft' },
  { name: 'GroomLab', what: 'Hair combing methods that came with humanoit.', licence: 'Apache 2.0', by: 'Nick Rutlinh, 2026' },
]
const TOOLS: Credit[] = [
  { name: 'three.js', what: 'Draws everything on the stage.', licence: 'MIT', by: 'three.js authors' },
  { name: 'three-mesh-bvh', what: 'Fast distances to a mesh.', licence: 'MIT', by: 'Garrett Johnson' },
  { name: 'React and Zustand', what: 'The interface.', licence: 'MIT', by: 'Meta, Poimandres' },
  { name: 'ONNX Runtime Web', what: 'Runs the networks in the browser.', licence: 'MIT', by: 'Microsoft' },
  { name: 'fflate', what: 'Compresses project files.', licence: 'MIT', by: 'Arjun Barrett' },
  { name: 'Lucide', what: 'Icons.', licence: 'ISC', by: 'Lucide contributors' },
  { name: 'Anybody', what: 'Typeface of the headings.', licence: 'SIL Open Font License', by: 'Tyler Finck, ETC' },
  { name: 'Instrument Sans', what: 'Typeface of the text.', licence: 'SIL Open Font License', by: 'Rodrigo Fuenzalida, Jordan Egstad' },
]

/** A fuller list may be delivered with the exporters. It is picked up when it is there. */
const found = import.meta.glob<{ CREDITS?: Credit[] }>('../../export/credits.ts', { eager: true })
const extra = Object.values(found).flatMap((m) => m.CREDITS ?? [])

/** The notices with the full texts of all licences, which have to travel with the site. A page of its own weight, so it is loaded on request. */
const [notices] = Object.values(import.meta.glob<string>('../../../THIRD_PARTY.md', { query: '?raw', import: 'default' }))

function Notices() {
  const [text, setText] = useState<string | null>(null)
  const [state, setState] = useState<'closed' | 'loading' | 'failed'>('closed')
  if (!notices) return null
  const read = () => {
    setState('loading')
    notices().then(setText, () => setState('failed'))
  }
  return (
    <section className={css.credits}>
      <h3>Full texts</h3>
      {text !== null ? (
        <pre className={css.notices} tabIndex={0} aria-label="Notices and licence texts">{text.replace(/^#+ /gm, '')}</pre>
      ) : state === 'loading' ? (
        <Spinner label="Loading the texts" />
      ) : (
        <>
          {state === 'failed' && <p className={css.small} role="alert">The texts could not be loaded. Check your connection and try again.</p>}
          <Button onClick={read}>Show the licence texts</Button>
        </>
      )}
    </section>
  )
}

function List({ title, items }: { title: string; items: Credit[] }) {
  return (
    <section className={css.credits}>
      <h3>{title}</h3>
      {items.map((c) => (
        <div key={c.name} className={css.credit}>
          <b>{c.name}</b>
          <p>{c.what}</p>
          <span className={css.small}>
            {c.licence}, {c.by}
          </span>
        </div>
      ))}
    </section>
  )
}

export function Credits({ open, onClose }: { open: boolean; onClose: () => void }) {
  const listed = new Set([...PROJECTS, ...SOURCES, ...TOOLS].map((c) => c.name.toLowerCase()))
  const more = extra.filter((c) => typeof c.name === 'string' && !listed.has(c.name.toLowerCase()))
  return (
    <Dialog title="Credits and licences" open={open} onClose={onClose}>
      <p className={css.lead}>3DYou stands on open work by many people. Thank you.</p>
      <List title="Built into 3DYou" items={PROJECTS} />
      <List title="Body, movement and sight" items={SOURCES} />
      <List title="Software and type" items={TOOLS} />
      {more.length > 0 && <List title="Also used" items={more} />}
      <Notices />
    </Dialog>
  )
}
