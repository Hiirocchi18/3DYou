export type ProjectFailure = 'not-a-project' | 'newer' | 'damaged' | 'full' | 'blocked' | 'missing'

/** The message is written for the person and says what to do. */
export class ProjectError extends Error {
  constructor(
    readonly code: ProjectFailure,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'ProjectError'
  }
}

const DAMAGED = 'This project file is damaged, so it was not opened. Use another copy of it if you have one.'

/** `detail` says what is wrong and goes to the console only. */
export const damaged = (detail: string, cause?: unknown) => new ProjectError('damaged', DAMAGED, { cause: cause ?? new Error(detail) })
