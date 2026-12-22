import type { Texture } from 'three/webgpu'
import { assetUrl, loadPack, type OnBytes } from '@/core/load'
import type { HeadPackData } from './headPack'
import type { HeadAssets } from './HeadParts'
import type { SkinBase } from './SkinMaterial'
import { eyeTexture, loadMasks, loadTexture, tile } from './textures'

/** An entry of the skin catalogue. Labels describe the tone and nothing else. */
export interface SkinInfo {
  id: string
  file: string
  label: string
  /** Average colour, sRGB hex. */
  color: string
}

/** What every avatar on a stage needs, loaded once per stage because textures belong to a renderer. */
export interface AvatarAssets {
  skin: SkinBase
  head: HeadAssets
  dispose(): void
}

export async function loadAvatarAssets(onBytes?: OnBytes): Promise<AvatarAssets> {
  const [pack, masks, relief, teeth, tongue, brows] = await Promise.all([
    loadPack<HeadPackData>('assets/head/head.pack', onBytes),
    loadMasks(),
    loadTexture('assets/skins/relief.webp', false),
    loadTexture('assets/head/teeth.webp', true),
    loadTexture('assets/head/tongue.webp', true),
    loadTexture('assets/head/brows.webp', false),
  ])
  const eye = eyeTexture()
  const textures: Texture[] = [...masks, tile(relief), teeth, tongue, brows, eye]
  return {
    skin: { masks, relief, head: pack.data },
    head: { pack, teeth, tongue, brows, eye },
    dispose: () => textures.forEach((t) => t.dispose()),
  }
}

let catalogue: Promise<SkinInfo[]> | undefined

/** The skins that come with the app, from light to deep. */
export function loadSkins(): Promise<SkinInfo[]> {
  catalogue ??= fetch(assetUrl('assets/skins/skins.json')).then(async (response) => {
    if (!response.ok) throw new Error(`The skin catalogue could not be loaded (${response.status}).`)
    return (await response.json()) as SkinInfo[]
  })
  catalogue.catch(() => (catalogue = undefined))
  return catalogue
}

export async function loadSkin(id: string): Promise<Texture> {
  const skins = await loadSkins()
  const info = skins.find((s) => s.id === id) ?? skins[0]
  return loadTexture(info.file, true)
}
