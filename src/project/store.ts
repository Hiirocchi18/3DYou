/**
 * Projects in the browser's own database. Documents are small and written often; scans and hair are large,
 * never change, and are kept once under a name made from their content, however many projects use them.
 */
import type { Strands } from '@/avatar/types'
import { fields, isName, readSpec, text } from './check'
import { damaged, ProjectError } from './errors'
import { hairBytes, hairFrom, homeFrom, ownHair, scanBytes, scanFrom, thumbnailFrom, type Project } from './file'

export interface ProjectInfo {
  id: string
  name: string
  /** Milliseconds since 1970. */
  saved: number
  bytes: number
  thumbnail: Blob | null
}

interface Row {
  id: string
  name: string
  saved: number
  bytes: number
  thumbnail: Uint8Array<ArrayBuffer> | null
  scan: string | null
  /** Missing in projects that were saved before it was kept. */
  home?: unknown
  /** Style id and name of the part. */
  hair: [style: string, part: string][]
}

const NAME = '3dyou'
const STORES = ['projects', 'documents', 'parts'] as const

const BLOCKED = 'This browser does not let 3DYou keep files here. Private windows and strict privacy settings do that. Save the project as a file instead.'
const FULL = 'There is no room left to save this avatar. Delete avatars you no longer need, or save this one as a file.'

function explain(error: unknown): ProjectError {
  if (error instanceof ProjectError) return error
  const name = error instanceof DOMException ? error.name : ''
  return name === 'QuotaExceededError' ? new ProjectError('full', FULL, { cause: error }) : new ProjectError('blocked', BLOCKED, { cause: error })
}

const done = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('The database gave no answer'))
  })

let database: Promise<IDBDatabase> | undefined

function connect(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('No database'))
    const request = indexedDB.open(NAME, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('projects', { keyPath: 'id' })
      request.result.createObjectStore('documents')
      request.result.createObjectStore('parts')
    }
    request.onsuccess = () => {
      const db = request.result
      const forget = () => {
        database = undefined
      }
      // another tab with a newer version wants to change the layout, or the browser cleared its storage
      db.onversionchange = () => {
        db.close()
        forget()
      }
      db.onclose = forget
      resolve(db)
    }
    request.onerror = () => reject(request.error ?? new Error('The database could not be opened'))
    request.onblocked = () => reject(new Error('The database is in use by an older version of this page'))
  })
  database.catch(() => (database = undefined))
  return database
}

type Work<T> = (store: (name: (typeof STORES)[number]) => IDBObjectStore) => Promise<T>

/** Runs work in one transaction: all of it happens, or nothing. The work may only wait for the database itself. */
async function transact<T>(mode: IDBTransactionMode, work: Work<T>): Promise<T> {
  try {
    const db = await connect()
    const transaction = db.transaction(STORES, mode)
    const finished = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error ?? new Error('Nothing was saved'))
    })
    // a failure of the work itself is the better explanation
    finished.catch(() => undefined)
    let result: T
    try {
      result = await work((name) => transaction.objectStore(name))
    } catch (error) {
      try {
        transaction.abort()
      } catch {
        // it had ended already
      }
      throw transaction.error?.name === 'QuotaExceededError' ? transaction.error : error
    }
    await finished
    return result
  } catch (error) {
    throw explain(error)
  }
}

/** A name for a block of bytes. Equal bytes get equal names. */
function nameOf(bytes: Uint8Array): string {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < bytes.length; i++) {
    a = Math.imul(a ^ bytes[i], 2654435761)
    b = Math.imul(b ^ bytes[i], 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return `${bytes.length.toString(36)}-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`
}

/** Removes scans and hair that no project uses any more. */
async function sweep(store: (name: (typeof STORES)[number]) => IDBObjectStore): Promise<void> {
  const rows = (await done(store('projects').getAll())) as Row[]
  const used = new Set(rows.flatMap((row) => [row.scan, ...row.hair.map(([, part]) => part)]))
  for (const key of await done(store('parts').getAllKeys())) if (!used.has(String(key))) store('parts').delete(key)
}

const infoOf = (row: Row): ProjectInfo => ({ id: row.id, name: row.name, saved: row.saved, bytes: row.bytes, thumbnail: thumbnailFrom(row.thumbnail) })

let asked = false

/** Keeps a project in this browser. Saving again with the same id replaces it; an unchanged scan is not written twice. */
export async function saveLocal(project: Project): Promise<ProjectInfo> {
  // everything slow happens before the transaction, which ends as soon as it is left waiting
  const spec = structuredClone(project.spec)
  const parts = new Map<string, Uint8Array<ArrayBuffer>>()
  const add = (bytes: Uint8Array<ArrayBuffer>) => {
    const key = nameOf(bytes)
    parts.set(key, bytes)
    return key
  }
  const scan = project.scan && add(await scanBytes(project.scan))
  const hair: Row['hair'] = []
  for (const [style, strands] of ownHair(project.hair)) hair.push([style, add(await hairBytes(strands))])
  const thumbnail = project.thumbnail && new Uint8Array(await project.thumbnail.arrayBuffer())
  let bytes = JSON.stringify(spec).length + (thumbnail?.length ?? 0)
  for (const part of parts.values()) bytes += part.length
  const row: Row = { id: project.id, name: text(spec.name, 120, '').trim() || 'My avatar', saved: Date.now(), bytes, thumbnail, scan, hair, ...(project.home && !project.scan && { home: structuredClone(project.home) }) }
  await transact('readwrite', async (store) => {
    for (const [key, part] of parts) if ((await done(store('parts').getKey(key))) === undefined) await done(store('parts').put(part, key))
    await done(store('documents').put(spec, project.id))
    await done(store('projects').put(row))
    await sweep(store)
  })
  if (!asked) {
    // browsers may clear storage they were not asked to keep
    asked = true
    navigator.storage?.persist?.().catch(() => undefined)
  }
  return infoOf(row)
}

/** When a project was last written here, by this tab or another one. Null when it is not in this browser. */
export async function lastSaved(id: string): Promise<number | null> {
  const row = await transact('readonly', async (store) => (await done(store('projects').get(id))) as Row | undefined)
  return row?.saved ?? null
}

/** Newest first. */
export async function listLocal(): Promise<ProjectInfo[]> {
  const rows = await transact('readonly', async (store) => (await done(store('projects').getAll())) as Row[])
  return rows.sort((a, b) => b.saved - a.saved).map(infoOf)
}

export async function openLocal(id: string): Promise<Project> {
  const { row, spec, scan, hair } = await transact('readonly', async (store) => {
    const row = (await done(store('projects').get(id))) as Row | undefined
    if (!row) throw new ProjectError('missing', 'This avatar is no longer saved in this browser. If you kept a project file, open that instead.')
    const part = async (key: string) => (await done(store('parts').get(key))) as Uint8Array<ArrayBuffer> | undefined
    const hair: [string, Uint8Array<ArrayBuffer> | undefined][] = []
    for (const [style, key] of row.hair) hair.push([style, await part(key)])
    return { row, spec: (await done(store('documents').get(id))) as unknown, scan: row.scan === null ? null : await part(row.scan), hair }
  })
  if (scan === undefined) throw damaged('The scan is missing')
  const own: Record<string, Strands> = {}
  for (const [style, bytes] of hair) if (bytes && isName(style)) own[style] = await hairFrom(bytes)
  return { id, spec: readSpec(fields(spec)), home: homeFrom(row.home), scan: scan && (await scanFrom(scan)), hair: own, thumbnail: thumbnailFrom(row.thumbnail) }
}

/** Removes the project and everything only it used. */
export async function deleteLocal(id: string): Promise<void> {
  await transact('readwrite', async (store) => {
    await done(store('projects').delete(id))
    await done(store('documents').delete(id))
    await sweep(store)
  })
}
