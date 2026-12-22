import '@/ui/styles/base.css'
import { Camera, Download, Hand, PersonStanding, Redo2, Smile, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Button, Cards, Dialog, Disclosure, IconButton, Notice, Section, Segmented, Select, SwingTag, Swatches, TapeProgress, TapeSlider, Toggle } from '@/ui/kit'

function Gallery() {
  const [height, setHeight] = useState(1.72)
  const [build, setBuild] = useState(0.12)
  const [tab, setTab] = useState<'body' | 'hands' | 'face'>('body')
  const [on, setOn] = useState(true)
  const [colour, setColour] = useState('#2c4a7c')
  const [card, setCard] = useState('tee')
  const [open, setOpen] = useState(false)
  return (
    <main style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 348px))', gap: 24, padding: 24, alignItems: 'start' }}>
      <div style={{ background: 'var(--paper)', borderRadius: 14, padding: 20, boxShadow: 'var(--shadow)' }}>
        <h2 style={{ fontStretch: `${100 + build * 45}%`, marginBottom: 18 }}>Body</h2>
        <Section title="Size" action={<Button kind="quiet">Reset</Button>}>
          <TapeSlider label="Height" value={height} min={1.4} max={2.1} step={0.005} unit="cm" home={1.76} format={(v) => (v * 100).toFixed(0)} parse={(t) => Number(t) / 100} onChange={setHeight} />
          <TapeSlider label="Build" value={build} min={-1} max={1} step={0.01} home={0.12} onChange={setBuild} hint="Slimmer to fuller" />
          <TapeSlider label="Disabled" value={0.3} min={0} max={1} disabled onChange={() => {}} />
        </Section>
        <Disclosure title="Torso" open>
          <Segmented label="Play on" value={tab} onChange={setTab} options={[{ value: 'body', label: 'Body', icon: PersonStanding }, { value: 'hands', label: 'Hands', icon: Hand }, { value: 'face', label: 'Face', icon: Smile }]} />
          <Toggle label="Cloth physics" hint="Garments swing and settle. Uses more battery." checked={on} onChange={setOn} />
        </Disclosure>
        <Disclosure title="Arms and legs">
          <p>Closed by default.</p>
        </Disclosure>
      </div>
      <div style={{ background: 'var(--paper)', borderRadius: 14, padding: 20, boxShadow: 'var(--shadow)', display: 'grid', gap: 18 }}>
        <Swatches label="Shirt colour" value={colour} onChange={setColour} colours={[{ name: 'Navy', hex: '#2c4a7c' }, { name: 'White', hex: '#f7f6f2' }, { name: 'Black', hex: '#1b1a19' }, { name: 'Moss', hex: '#5d6b3b' }, { name: 'Brick', hex: '#9c3f2c' }]} />
        <Cards label="Tops" value={card} onChange={setCard} items={['tee', 'shirt', 'hoodie', 'none'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1), picture: <PersonStanding aria-hidden size={38} /> }))} />
        <Select label="Fabric" value="cotton" onChange={() => {}} options={[{ value: 'cotton', label: 'Cotton jersey' }, { value: 'denim', label: 'Denim' }]} />
        <Notice tone="warn">Your feet are outside the photo, so your legs are an estimate.</Notice>
        <Notice tone="ok">Project saved.</Notice>
        <TapeProgress value={0.62} label="Measuring" />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button kind="primary" icon={Download}>Export</Button>
          <Button icon={Camera}>Snapshot</Button>
          <Button kind="quiet" onClick={() => setOpen(true)}>Open dialog</Button>
          <IconButton label="Undo" icon={Undo2} />
          <IconButton label="Redo" icon={Redo2} disabled />
          <IconButton label="Hands" icon={Hand} pressed={on} onClick={() => setOn(!on)} />
        </div>
      </div>
      <SwingTag>
        <h2>Linen shirt</h2>
        <p style={{ marginTop: 8 }}>A tag with real content on it.</p>
      </SwingTag>
      <Dialog title="Start over?" open={open} onClose={() => setOpen(false)} actions={<><Button kind="quiet" onClick={() => setOpen(false)}>Keep editing</Button><Button kind="primary" onClick={() => setOpen(false)}>Start over</Button></>}>
        <p>This closes the current avatar. Save it first if you want to come back to it.</p>
      </Dialog>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<Gallery />)
