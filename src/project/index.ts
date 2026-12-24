/**
 * Saving and opening avatars. A project is the document, the scan behind it and hair a person brought along.
 * Everything stays on this device: in the browser's own storage, or in a .3dyou file.
 */
export { ProjectError, type ProjectFailure } from './errors'
export { packProject, readProject, type Project } from './file'
export { packScan, packStrands, unpackScan, unpackStrands, type PackScanOptions } from './scan'
export { deleteLocal, lastSaved, listLocal, openLocal, saveLocal, type ProjectInfo } from './store'
export { startWorker } from './worker'
