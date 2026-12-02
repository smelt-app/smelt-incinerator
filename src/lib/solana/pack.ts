/**
 * Greedy packing of instruction groups into transactions. A group (for example
 * harvest + burn + close for one account) is never split across transactions,
 * so each account either fully succeeds or fully fails.
 */
export interface PackGroup<I, K = string> {
  key: K
  instructions: I[]
}

export interface Packed<I, K = string> {
  keys: K[]
  instructions: I[]
}

export interface PackOptions<I> {
  /** Does this instruction list fit in one transaction? */
  fits: (instructions: I[]) => boolean
  /** Hard cap on groups per transaction (keeps compute and failure blast radius small). */
  maxGroups: number
}

export class GroupTooLargeError extends Error {
  readonly key: string
  constructor(key: string) {
    super(`Operation ${key} does not fit in a single transaction`)
    this.name = 'GroupTooLargeError'
    this.key = key
  }
}

export function packGroups<I, K = string>(groups: PackGroup<I, K>[], opts: PackOptions<I>): Packed<I, K>[] {
  const out: Packed<I, K>[] = []
  let current: Packed<I, K> = { keys: [], instructions: [] }
  for (const g of groups) {
    if (!opts.fits(g.instructions)) throw new GroupTooLargeError(String(g.key))
    const candidate = [...current.instructions, ...g.instructions]
    if (current.keys.length < opts.maxGroups && opts.fits(candidate)) {
      current = { keys: [...current.keys, g.key], instructions: candidate }
      continue
    }
    if (current.keys.length) out.push(current)
    current = { keys: [g.key], instructions: [...g.instructions] }
  }
  if (current.keys.length) out.push(current)
  return out
}
