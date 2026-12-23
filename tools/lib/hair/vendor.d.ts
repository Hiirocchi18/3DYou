/** Types for the parts of Humanoit's hair studio (MIT) that the hair library is built with. */
declare module '@vendor/humanoit/hair/hair-studio/design/fit.js' {
  import type { DesignSpec, LockGroom } from './humanoit'
  export function designHair(spec: DesignSpec): { recipe: object; warnings: string[] }
  export function finishDesign(groom: LockGroom, spec: DesignSpec): void
}

declare module '@vendor/humanoit/hair/hair-studio/author.js' {
  import type { LockGroom } from './humanoit'
  export function authorHair(recipe: object): { data: { fibers: Float32Array; src: Float32Array; links: ArrayLike<number> }; groom: LockGroom }
}

declare module '@vendor/humanoit/hair/hair-studio/contact.js' {
  export function contactField(surfaces: { positions: Float32Array; index: ArrayLike<number> }[]): object
}

declare module '@vendor/humanoit/hair/hair-studio/settle.js' {
  export function settle(styled: { out: Float32Array; holds: Float32Array }, fibers: { out: Float32Array; ids: ArrayLike<number> }, field: object, pose: null, curled: unknown): unknown
}
