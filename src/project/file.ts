/** The .3dyou file: a zip archive with the document as JSON, the scan, hair and a small picture. */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import type { AvatarSpec } from '@/avatar/spec'
import type { Scan, Strands } from '@/avatar/types'
import { fields, isFields, isName, readSpec } from './check'
import { damaged, ProjectError } from './errors'
import { pictureSize } from './pictures'
import { packScan, packStrands, unpackScan, unpackStrands } from './scan'

export interface Project {
  id: string
  spec: AvatarSpec
  scan: Scan | null
  /** What undoing every change leads back to. An avatar from a photo gets it from its scan. */
  home?: AvatarSpec | null
  /** Hair made from a person's own mesh, by the style id the document uses for it ("mesh:…"). */
  hair: Record<string, Strands>
  /** Small picture for the list, WebP or PNG. */
  thumbnail: Blob | null
}

const FORMAT = '3dyou'
export const FILE_VERSION = 1
const MB = 1024 * 1024
/** Limits per entry, unpacked. Scans and hair are packed on their own, so their size here is that in the file. */
const LIMITS: [RegExp, number][] = [
  [/^project\.json$/, 2 * MB],
  [/^scan\.pack$/, 256 * MB],
  [/^hair-\d\d?\.pack$/, 64 * MB],
  [/^thumbnail$/, 2 * MB],
]
const MOST_HAIR = 12

interface Header {
  format: string
  version: number
  spec: AvatarSpec
  home?: AvatarSpec
  scan: boolean
  /** Style ids; the hair of the first one is in hair-0.pack. */
  hair: string[]
}

/** Packed bytes of scans and hair that did not change since, so that saving again neither works nor loses quality twice. */
const packed = new WeakMap<Scan | Strands, Promise<Uint8Array<ArrayBuffer>>>()

function once<T extends Scan | Strands>(value: T, pack: (value: T) => Promise<Uint8Array<ArrayBuffer>>): Promise<Uint8Array<ArrayBuffer>> {
  let bytes = packed.get(value)
  if (!bytes) {
    bytes = pack(value)
    packed.set(value, bytes)
    bytes.catch(() => packed.delete(value))
  }
  return bytes
}
export const scanBytes = (scan: Scan) => once(scan, (s) => packScan(s))
export const hairBytes = (hair: Strands) => once(hair, packStrands)

export async function scanFrom(bytes: Uint8Array<ArrayBuffer>): Promise<Scan> {
  const scan = await unpackScan(bytes)
  packed.set(scan, Promise.resolve(bytes))
  return scan
}
export async function hairFrom(bytes: Uint8Array<ArrayBuffer>): Promise<Strands> {
  const hair = await unpackStrands(bytes)
  packed.set(hair, Promise.resolve(bytes))
  return hair
}

/** Projects from before it was kept have none. */
export const homeFrom = (v: unknown): AvatarSpec | null => (isFields(v) ? readSpec(v) : null)

/** A picture for the list, if the bytes really are a small one. */
export function thumbnailFrom(bytes: Uint8Array | null | undefined): Blob | null {
  const size = bytes && pictureSize(bytes)
  if (!bytes || !size || size[0] > 2048 || size[1] > 2048) return null
  return new Blob([new Uint8Array(bytes)], { type: bytes[0] === 0x89 ? 'image/png' : 'image/webp' })
}

/** Only hair the document can refer to is kept. */
export const ownHair = (hair: Record<string, Strands>): [string, Strands][] => Object.entries(hair).filter(([style]) => isName(style)).slice(0, MOST_HAIR)

export async function packProject(project: Project): Promise<Blob> {
  const hair = ownHair(project.hair)
  const header: Header = { format: FORMAT, version: FILE_VERSION, spec: project.spec, ...(project.home && !project.scan && { home: project.home }), scan: project.scan !== null, hair: hair.map(([style]) => style) }
  // everything but the document is compressed already
  const files: Parameters<typeof zipSync>[0] = { 'project.json': [strToU8(JSON.stringify(header)), { level: 6 }] }
  if (project.scan) files['scan.pack'] = await scanBytes(project.scan)
  for (const [i, [, strands]] of hair.entries()) files[`hair-${i}.pack`] = await hairBytes(strands)
  if (project.thumbnail) files.thumbnail = new Uint8Array(await project.thumbnail.arrayBuffer())
  // a fixed date keeps equal projects equal, and tells nobody when they were made
  return new Blob([zipSync(files, { level: 0, mtime: new Date(1980, 0, 1, 12) }) as Uint8Array<ArrayBuffer>], { type: 'application/x-3dyou' })
}

const foreign = () => new ProjectError('not-a-project', 'This is not a 3DYou project. Choose a file that ends in .3dyou. To start from a picture, choose "Choose a photo" instead.')

const newId = () => (typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''))

/** Opens a project file. The project gets an id of its own, so that opening a copy never replaces a saved avatar. */
export async function readProject(file: Blob): Promise<Project> {
  if (file.size > 512 * MB) throw foreign()
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw foreign()
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes, {
      filter: ({ name, originalSize }) => {
        const limit = LIMITS.find(([pattern]) => pattern.test(name))?.[1]
        if (limit === undefined) return false
        if (originalSize > limit) throw damaged(`"${name}" is too large`)
        return true
      },
    })
  } catch (error) {
    throw error instanceof ProjectError ? error : damaged('The archive cannot be read', error)
  }
  if (!files['project.json']) throw foreign()
  let header: Record<string, unknown>
  try {
    header = fields(JSON.parse(strFromU8(files['project.json'])))
  } catch (error) {
    throw damaged('The document is not valid JSON', error)
  }
  if (header.format !== FORMAT || typeof header.version !== 'number') throw foreign()
  if (header.version > FILE_VERSION) throw new ProjectError('newer', 'This project was made with a newer version of 3DYou. Reload the page to get that version, then open it again.')
  const own = (name: string) => {
    const part = files[name]
    if (!part) throw damaged(`"${name}" is missing`)
    return new Uint8Array(part)
  }
  const spec = readSpec(header.spec)
  const scan = header.scan === true ? await scanFrom(own('scan.pack')) : null
  const hair: Record<string, Strands> = {}
  if (Array.isArray(header.hair)) for (const [i, style] of header.hair.slice(0, MOST_HAIR).entries()) if (isName(style)) hair[style] = await hairFrom(own(`hair-${i}.pack`))
  return { id: newId(), spec: { ...spec, scan: scan?.id ?? null }, home: homeFrom(header.home), scan, hair, thumbnail: thumbnailFrom(files.thumbnail) }
}
