/** Types for the vendored garment builders of Humanoit (MIT), which are plain JavaScript. */
declare module '@vendor/humanoit/clothing/night/*.js' {
  import type { GarmentBuilder, HumanoitBody, HumanoitFrame, HumanoitItem, HumanoitRegion } from '@/wardrobe/humanoit'
  export const regions: Record<string, HumanoitRegion>
  export const clearance: number | undefined
  export function cut(builder: GarmentBuilder, body: HumanoitBody, frame: HumanoitFrame, item: HumanoitItem): void
}

declare module '@vendor/humanoit/clothing/eyewear/clothing/night/glasses.js' {
  export * from '@vendor/humanoit/clothing/night/*.js'
}

declare module '@vendor/humanoit/clothing/jacket-builder.js' {
  import type { GarmentBuilder, HumanoitFrame } from '@/wardrobe/humanoit'
  export function jacketBuilder(frame: HumanoitFrame): GarmentBuilder
}
