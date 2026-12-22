/**
 * The binary container for generated assets and saved projects: a JSON header followed by typed arrays.
 *
 *   bytes 0-3   "3DYP"
 *   bytes 4-7   header length in bytes (uint32, little endian)
 *   header      { data: <any JSON>, arrays: [{ name, type, offset, length }] }
 *   arrays      each aligned to 8 bytes; offsets count from the end of the padded header
 *
 * Files may be gzipped as a whole. readPack detects that from the first bytes, so the file name never
 * decides it (servers treat a .gz ending in different ways).
 */

const TYPES = { Float32Array, Float64Array, Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint32Array }
type TypeName = keyof typeof TYPES
export type PackArray = InstanceType<(typeof TYPES)[TypeName]>

export interface Pack<T> {
  data: T
  arrays: Record<string, PackArray>
}

interface Entry {
  name: string
  type: TypeName
  offset: number
  length: number
}

const MAGIC = 0x50594433 // "3DYP" as a little-endian uint32
const align = (n: number) => (n + 7) & ~7

const typeName = (array: PackArray): TypeName => {
  for (const name of Object.keys(TYPES) as TypeName[]) if (array instanceof TYPES[name]) return name
  throw new Error('Unsupported array type')
}

export function writePack<T>(data: T, arrays: Record<string, PackArray>): Uint8Array<ArrayBuffer> {
  let offset = 0
  const entries: Entry[] = Object.entries(arrays).map(([name, array]) => {
    const entry = { name, type: typeName(array), offset, length: array.length }
    offset = align(offset + array.byteLength)
    return entry
  })
  const header = new TextEncoder().encode(JSON.stringify({ data, arrays: entries }))
  const base = align(8 + header.length)
  const out = new Uint8Array(base + offset)
  const view = new DataView(out.buffer)
  view.setUint32(0, MAGIC, true)
  view.setUint32(4, header.length, true)
  out.set(header, 8)
  for (const entry of entries) {
    const array = arrays[entry.name]
    out.set(new Uint8Array(array.buffer, array.byteOffset, array.byteLength), base + entry.offset)
  }
  return out
}

/** Reads an uncompressed pack. Arrays are views into the buffer, not copies. */
export function parsePack<T>(buffer: ArrayBuffer): Pack<T> {
  const view = new DataView(buffer)
  if (buffer.byteLength < 8 || view.getUint32(0, true) !== MAGIC) throw new Error('Not a 3DYou asset file')
  const length = view.getUint32(4, true)
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, length))) as { data: T; arrays: Entry[] }
  const base = align(8 + length)
  const arrays: Record<string, PackArray> = {}
  for (const { name, type, offset, length: count } of header.arrays) {
    const Type = TYPES[type]
    if (!Type || base + offset + count * Type.BYTES_PER_ELEMENT > buffer.byteLength) throw new Error('This asset file is damaged')
    arrays[name] = new Type(buffer, base + offset, count)
  }
  return { data: header.data, arrays }
}

export async function readPack<T>(bytes: ArrayBuffer | Uint8Array<ArrayBuffer>): Promise<Pack<T>> {
  const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (source[0] !== 0x1f || source[1] !== 0x8b) {
    const aligned = source.byteOffset % 8 === 0 && source.byteLength === source.buffer.byteLength
    return parsePack(aligned ? source.buffer : source.slice().buffer)
  }
  const plain = new Blob([source]).stream().pipeThrough(new DecompressionStream('gzip'))
  return parsePack(await new Response(plain).arrayBuffer())
}
