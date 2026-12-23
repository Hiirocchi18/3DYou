/** Packing and unpacking with limits: a small file must not be able to fill the memory. */
import { packInts, unpackInts } from '@/core/codec'
import { parsePack, writePack, type Pack, type PackArray } from '@/core/pack'
import { damaged } from './errors'

/** Arrays on their way into a pack, whatever kind of buffer they sit on. */
export type Arrays = Record<string, Float32Array | Uint8Array | Uint16Array | Uint32Array>
/** Arrays that came out of one. */
export type Packed = Record<string, PackArray>

const MB = 1024 * 1024
/** Unpacked size of a scan or a head of hair. Raw pictures, as tools write them, take the most. */
const LARGEST = 768 * MB

async function pump(bytes: Uint8Array<ArrayBuffer>, through: ReadableWritablePair<Uint8Array, BufferSource>, most: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([bytes]).stream().pipeThrough(through).getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > most) {
      await reader.cancel()
      throw damaged('The file unpacks to more than it should')
    }
    parts.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** A gzipped pack. */
export const shut = <T>(data: T, arrays: Arrays): Promise<Uint8Array<ArrayBuffer>> => pump(writePack(data, arrays as Record<string, PackArray>), new CompressionStream('gzip') as ReadableWritablePair<Uint8Array, BufferSource>, LARGEST)

/** Reads a gzipped pack from a file nobody vouches for. The data still has to be checked by the caller. */
export async function open(bytes: Uint8Array): Promise<Pack<unknown>> {
  try {
    const own = new Uint8Array(bytes)
    const plain = own[0] === 0x1f && own[1] === 0x8b ? await pump(own, new DecompressionStream('gzip') as ReadableWritablePair<Uint8Array, BufferSource>, LARGEST) : own
    return parsePack<unknown>(plain.buffer)
  } catch (error) {
    throw damaged('A part of the file cannot be unpacked', error)
  }
}

/** Measures in metres, rounded to `step`, which gzip shrinks to about a third of plain floats. */
export function packMetres(values: Float32Array, step: number): Uint8Array<ArrayBuffer> {
  const whole = new Int32Array(values.length)
  for (let i = 0; i < whole.length; i++) whole[i] = Math.round(values[i] / step)
  return packInts(whole, 3)
}

export function unpackMetres(bytes: PackArray | undefined, count: number, step: number, limit: number, what: string): Float32Array<ArrayBuffer> {
  if (!(bytes instanceof Uint8Array) || bytes.length !== count * 9) throw damaged(`${what} has the wrong length`)
  return finite(unpackInts(bytes, 3, step), count * 3, limit, what)
}

/** Copies out an array after checking its kind and length. Packs hand out views that would keep the whole file alive. */
export function take<T extends PackArray>(array: PackArray | undefined, Type: { new (length: number): T; readonly name: string }, length: number, what: string): T {
  if (!(array instanceof Type) || array.length !== length) throw damaged(`${what} has the wrong length or kind`)
  return array.slice() as T
}

export function finite<T extends Float32Array>(values: T, length: number, limit: number, what: string): T {
  if (values.length !== length) throw damaged(`${what} has the wrong length`)
  for (let i = 0; i < length; i++) if (!(Math.abs(values[i]) <= limit)) throw damaged(`${what} holds a number that makes no sense`)
  return values
}

export function below<T extends Uint8Array | Uint16Array | Uint32Array>(values: T, limit: number, what: string): T {
  for (let i = 0; i < values.length; i++) if (values[i] >= limit) throw damaged(`${what} points outside its list`)
  return values
}

/** A whole number in a range, for counts that decide how much memory is used. */
export function count(value: unknown, low: number, high: number, what: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < low || value > high) throw damaged(`${what} is out of range`)
  return value
}
