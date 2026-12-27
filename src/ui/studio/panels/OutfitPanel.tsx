import { ArrowLeft, ArrowRight, X } from 'lucide-react'
import { useState } from 'react'
import { useAvatar } from '@/avatar/store'
import type { Hex, OutfitItem } from '@/avatar/spec'
import type { GarmentSlot, Scan } from '@/avatar/types'
import { assetUrl } from '@/core/load'
import { named } from '@/ui/colours'
import { Button, Chips, IconButton, Section, Select, Swatches, SwingTag, TapeSlider, Toggle } from '@/ui/kit'
import { FABRICS, PRINTS, WARDROBE } from '@/wardrobe'
import { garmentInfo, garmentLabel, garmentSlot, moveLayer, putOn, takeOff } from '../garments'
import { fromPercent, PanelHead, percent } from './common'
import { partOf } from '@/studio/photoParts'
import { PhotoPiece } from './PhotoPiece'
import css from './panels.module.css'

type Shelf = 'photo' | 'tops' | 'bottoms' | 'dresses' | 'jackets' | 'shoes' | 'extras'
/** Pieces that came to the wardrobe after its shelf pictures were taken; theirs lie with the other previews. */
const LATER = new Set(['check-shirt', 'roll-neck', 'cardigan', 'blazer', 'bomber', 'chinos', 'chino-shorts', 'midi-skirt', 'jersey-dress', 'low-tops', 'leather-sneakers', 'cap', 'glasses', 'sunglasses'])
const SHELVES: { value: Exclude<Shelf, 'photo'>; label: string; slots: GarmentSlot[] }[] = [
  { value: 'tops', label: 'Tops', slots: ['top'] },
  { value: 'bottoms', label: 'Trousers and skirts', slots: ['bottom'] },
  { value: 'dresses', label: 'Dresses', slots: ['dress'] },
  { value: 'jackets', label: 'Jackets', slots: ['outer'] },
  { value: 'shoes', label: 'Shoes and socks', slots: ['shoes', 'socks'] },
  { value: 'extras', label: 'Hats and extras', slots: ['hat', 'glasses', 'accessory'] },
]
let lastShelf: Shelf | null = null

const change = (key: string, recipe: (outfit: OutfitItem[]) => OutfitItem[], done = true) => useAvatar.getState().edit(key, ({ outfit }) => ({ outfit: recipe(outfit) }), done)
const adjust = (key: string, garment: string, values: (item: OutfitItem) => Partial<OutfitItem>, done = true) =>
  change(`${key} ${garment}`, (outfit) => outfit.map((item) => (item.garment === garment ? { ...item, ...values(item) } : item)), done)

/** Pieces of one kind can change places. Everything else has its natural layer. */
const neighbour = (outfit: OutfitItem[], item: OutfitItem, scan: Scan | null, by: 1 | -1) => {
  const other = outfit[outfit.indexOf(item) + by]
  return other !== undefined && garmentSlot(other.garment, scan) === garmentSlot(item.garment, scan)
}

/** Pieces from a photo that neither a fabric nor a fit can be chosen for: frames, watches, gloves, leather. */
const NOT_CLOTH: ReadonlySet<GarmentSlot> = new Set(['glasses', 'accessory', 'shoes', 'socks'])

/** Cloth a pattern is printed on when the garment keeps its own. */
const GROUND: Partial<Record<GarmentSlot, string>> = { top: 'jersey', bottom: 'twill', dress: 'poplin', outer: 'wool' }

export function OutfitPanel() {
  const outfit = useAvatar((s) => s.spec.outfit)
  const scan = useAvatar((s) => s.scan)
  const fromPhoto = scan?.garments ?? []
  const [shelf, setShelf] = useState<Shelf>(lastShelf && (lastShelf !== 'photo' || fromPhoto.length) ? lastShelf : fromPhoto.length ? 'photo' : 'tops')
  const [chosen, setChosen] = useState<string | null>(outfit.at(-1)?.garment ?? null)
  const [layer, setLayer] = useState(false)
  const selected = outfit.find((item) => item.garment === chosen) ?? null
  const slots = SHELVES.find((s) => s.value === shelf)?.slots ?? []
  const goods = shelf === 'photo' ? fromPhoto.map((g) => ({ id: g.id, label: g.label })) : WARDROBE.filter((g) => slots.includes(g.slot))
  return (
    <>
      <PanelHead title="Outfit" sections={['outfit']} />
      <Section title="On the rail">
        <Rail outfit={outfit} scan={scan} chosen={selected?.garment ?? null} onChoose={setChosen} />
        {selected && <Tag key={selected.garment} item={selected} scan={scan} inner={neighbour(outfit, selected, scan, -1)} outer={neighbour(outfit, selected, scan, 1)} />}
      </Section>
      <Section title="Wardrobe">
        <Chips
          label="Kind of clothes"
          value={shelf}
          options={[...(fromPhoto.length ? [{ value: 'photo' as const, label: 'From your photo' }] : []), ...SHELVES]}
          onChange={(s) => {
            lastShelf = s
            setShelf(s)
          }}
        />
        {(shelf === 'tops' || shelf === 'jackets') && <Toggle label="Wear over what is on" hint="Off, a new piece replaces the one before." checked={layer} onChange={setLayer} />}
        <div className={css.goods} role="group" aria-label="Clothes to put on">
          {goods.map(({ id, label }) => {
            const worn = outfit.some((item) => item.garment === id)
            return (
              <button
                key={id}
                type="button"
                className={css.good}
                aria-pressed={worn}
                onClick={() => {
                  change(`wear ${id}`, (now) => (worn ? takeOff(now, id, scan) : putOn(now, id, scan, layer)))
                  setChosen(worn ? null : id)
                }}
              >
                <Picture id={id} scan={scan} />
                <span>{label}</span>
              </button>
            )
          })}
        </div>
      </Section>
    </>
  )
}

const intoView = (item: HTMLLIElement | null) => {
  const rail = item?.closest<HTMLElement>('[data-rail]')
  if (item && rail) rail.scrollLeft = item.offsetLeft - (rail.clientWidth - item.offsetWidth) / 2
}

function Rail({ outfit, scan, chosen, onChoose }: { outfit: OutfitItem[]; scan: Scan | null; chosen: string | null; onChoose: (id: string) => void }) {
  if (!outfit.length) return <p className={css.note}>Nothing hangs here yet. The avatar wears its plain tank top and shorts. Choose something below.</p>
  return (
    <div className={css.rail} data-rail>
      <ol aria-label="Worn now, from the skin outwards">
        {outfit.map(({ garment }) => (
          <li key={garment} ref={garment === chosen ? intoView : undefined}>
            <button type="button" aria-pressed={garment === chosen} onClick={() => onChoose(garment)}>
              <svg viewBox="0 0 40 24" aria-hidden>
                <path d="M20 11V8.5c3.4-.6 3.6-5.6 0-5.8-2-.1-3 1.200-3 2.600M20 11 4 21h32L20 11Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
              </svg>
              <Picture id={garment} scan={scan} />
              <span>{garmentLabel(garment, scan)}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** Fabric and pattern are stored together, as "poplin+gingham". */
function Cloth({ item: { garment, fabric, colors }, slot }: { item: OutfitItem; slot: GarmentSlot }) {
  const [cloth = '', pattern = ''] = fabric?.split('+') ?? []
  const print = PRINTS.find((p) => p.id === pattern)
  const choose = (nextCloth: string, nextPattern: string) =>
    adjust('fabric', garment, () => ({ fabric: nextPattern ? `${nextCloth || (GROUND[slot] ?? 'jersey')}+${nextPattern}` : nextCloth || null }))
  return (
    <>
      <div className={css.pair}>
        <Select label="Fabric" value={cloth} options={[{ value: '', label: 'Original' }, ...FABRICS.map((f) => ({ value: f.id, label: f.label }))]} onChange={(id) => choose(id, pattern)} />
        <Select label="Pattern" value={pattern} options={[{ value: '', label: 'Plain' }, ...PRINTS.map((p) => ({ value: p.id, label: p.label }))]} onChange={(id) => choose(cloth, id)} />
      </div>
      {print &&
        (['print', 'print2'] as const).slice(0, print.colors[0] === print.colors[1] ? 1 : 2).map((slotId, i) => (
          <Swatches
            key={slotId}
            label={i ? 'Second pattern colour' : 'Pattern colour'}
            value={colors[slotId] ?? print.colors[i]}
            colours={named(['#f2efe9', '#1d1e21', '#22314a', '#b3322b', '#d9a441', '#3f6b52', '#c98a93'])}
            onChange={(hex, done) => adjust(`colour ${slotId}`, garment, (it) => ({ colors: { ...it.colors, [slotId]: hex as Hex } }), done)}
          />
        ))}
    </>
  )
}

function Picture({ id, scan }: { id: string; scan: Scan | null }) {
  const info = garmentInfo(id)
  if (info) return <img src={assetUrl(LATER.has(id) ? `assets/previews/garment-${id}.webp` : info.thumbnail)} alt="" loading="lazy" draggable={false} />
  return <PhotoPiece part={partOf(id, garmentSlot(id, scan))} className={css.cloth} />
}

/** Everything that can be changed about one piece, printed on its tag. */
function Tag({ item, scan, inner, outer }: { item: OutfitItem; scan: Scan | null; inner: boolean; outer: boolean }) {
  const { garment, colors, ease } = item
  const info = garmentInfo(garment)
  const home = useAvatar((s) => s.home.outfit.find((i) => i.garment === garment))
  const slot = garmentSlot(garment, scan)
  const cloth = info ? Boolean(info.fabrics) : !NOT_CLOTH.has(slot)
  const canEase = info ? info.ease : cloth
  return (
    <SwingTag className={css.garmentTag}>
      <div className={css.tagBody}>
        <div className={css.tagHead}>
          <h4>{garmentLabel(garment, scan)}</h4>
          <IconButton label={`Take off ${garmentLabel(garment, scan).toLowerCase()}`} icon={X} onClick={() => change(`wear ${garment}`, (outfit) => takeOff(outfit, garment, scan))} />
        </div>
        {info ? (
          info.colours.map((slot) => (
            <Swatches key={slot.id} label={slot.label} value={colors[slot.id] ?? slot.color} colours={named([slot.color, ...slot.palette])} onChange={(hex, done) => adjust(`colour ${slot.id}`, garment, (i) => ({ colors: { ...i.colors, [slot.id]: hex as Hex } }), done)} />
          ))
        ) : (
          <>
            <p className={css.note}>{cloth ? 'Cut from your photo, with its own colour and print.' : 'Taken from your photo, with its own shape and colour.'}</p>
            <Toggle label="Tint it" checked={colors.main !== undefined} onChange={(on) => adjust('dye', garment, () => ({ colors: on ? { main: '#2f5d8a' as Hex } : ({} as OutfitItem['colors']) }))} />
            {colors.main && <Swatches label="Colour" quietLabel value={colors.main} colours={named(['#f2efe9', '#1d1e21', '#8b8f96', '#2f5d8a', '#b3322b', '#d29a3c', '#4d5a3f', '#c98a93'])} onChange={(hex, done) => adjust('colour main', garment, () => ({ colors: { main: hex as Hex } }), done)} />}
          </>
        )}
        {cloth && <Cloth item={item} slot={slot} />}
        {canEase && <TapeSlider label="Fit" value={ease} home={home?.ease ?? 0} min={-1} max={1} ends={['tighter', 'looser']} format={percent} parse={fromPercent} onChange={(v, done) => adjust('ease', garment, () => ({ ease: v }), done)} />}
        {info?.adjustments.map((a) => (
          <TapeSlider
            key={a.id}
            label={a.label}
            value={item.adjust[a.id] ?? 0}
            home={home?.adjust[a.id] ?? 0}
            min={-1}
            max={1}
            ends={a.ends}
            format={percent}
            parse={fromPercent}
            onChange={(v, done) => adjust(`adjust ${a.id}`, garment, (i) => ({ adjust: { ...i.adjust, [a.id]: v } }), done)}
          />
        ))}
        {(inner || outer) && (
          <div className={css.layers}>
            <Button icon={ArrowLeft} disabled={!inner} onClick={() => change('layer', (outfit) => moveLayer(outfit, garment, -1))}>
              Further in
            </Button>
            <Button icon={ArrowRight} disabled={!outer} onClick={() => change('layer', (outfit) => moveLayer(outfit, garment, 1))}>
              Further out
            </Button>
          </div>
        )}
      </div>
    </SwingTag>
  )
}
