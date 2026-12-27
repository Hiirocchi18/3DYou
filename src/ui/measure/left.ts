/** How long measuring still takes, told from how long it has taken so far. Devices differ too much for a fixed number. */

/** Progress at which the networks have read the photo. Until then it moves in leaps, and an estimate would jump to and fro. */
const READ = 0.42
/** Which part of the time after the downloads has passed at which progress, from stopwatch runs with several photos. */
const CLOCK: readonly [done: number, time: number][] = [[0.12, 0], [READ, 0.56], [0.62, 0.69], [0.86, 0.82], [0.93, 0.89], [1, 1]]

export function timeShare(done: number): number {
  const at = CLOCK.findIndex(([d]) => d >= done)
  if (at < 0) return 1
  if (at === 0) return 0
  const [[d0, t0], [d1, t1]] = [CLOCK[at - 1], CLOCK[at]]
  return t0 + ((done - d0) / (d1 - d0)) * (t1 - t0)
}

/** In words, or null as long as it would only be a guess. `seconds` have passed since the photo began to be measured. */
export function timeLeft(seconds: number, done: number): string | null {
  const share = timeShare(done)
  if (seconds < 6 || done < READ) return null
  const left = (seconds * (1 - share)) / share
  if (left < 45) return 'Less than a minute left.'
  const minutes = Math.round(left / 60)
  return minutes <= 1 ? 'About a minute left.' : `About ${minutes} minutes left.`
}
