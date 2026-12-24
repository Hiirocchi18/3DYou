/**
 * The larger modules, each loaded when it is first needed, so that the start screen stays light. The developer
 * page and the tests put stand-ins here before the app starts.
 */
import type { Engine } from './engine'

export interface Services {
  scan: () => Promise<Pick<typeof import('@/scan'), 'scanPhoto' | 'specFromScan'>>
  project: () => Promise<Pick<typeof import('@/project'), 'saveLocal' | 'lastSaved' | 'listLocal' | 'openLocal' | 'deleteLocal' | 'packProject' | 'readProject'>>
  exporter: () => Promise<Pick<typeof import('@/export'), 'FORMATS' | 'download'>>
  engine: () => Promise<Engine>
}

export const services: Services = {
  scan: () => import('@/scan'),
  project: () => import('@/project'),
  exporter: () => import('@/export'),
  engine: () => import('./engine').then((m) => m.engine),
}
