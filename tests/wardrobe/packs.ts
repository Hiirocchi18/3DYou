import { readFileSync } from 'node:fs'
import { readPack } from '@/core/pack'
import { useLoader, type FittedData } from '@/wardrobe/fitted'

/** Garment packs from disk instead of the network. */
export const packsFromDisk = () => useLoader((id) => readPack<FittedData>(new Uint8Array(readFileSync(`public/assets/wardrobe/${id}.pack`))))
