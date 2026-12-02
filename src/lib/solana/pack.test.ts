import { describe, expect, it } from 'vitest'
import { GroupTooLargeError, packGroups } from './pack'

const fits = (limit: number) => (ixs: number[]) => ixs.reduce((s, x) => s + x, 0) <= limit

describe('packGroups', () => {
  it('fills transactions greedily without splitting a group', () => {
    const groups = [
      { key: 'a', instructions: [3, 3] },
      { key: 'b', instructions: [3] },
      { key: 'c', instructions: [4] },
    ]
    const out = packGroups(groups, { fits: fits(10), maxGroups: 10 })
    expect(out.map((t) => t.keys)).toEqual([['a', 'b'], ['c']])
    expect(out[0].instructions).toEqual([3, 3, 3])
  })
  it('respects the per-transaction group cap', () => {
    const groups = Array.from({ length: 5 }, (_, i) => ({ key: `k${i}`, instructions: [1] }))
    expect(packGroups(groups, { fits: fits(100), maxGroups: 2 }).map((t) => t.keys.length)).toEqual([2, 2, 1])
  })
  it('throws for a group that can never fit', () => {
    expect(() => packGroups([{ key: 'big', instructions: [50] }], { fits: fits(10), maxGroups: 5 })).toThrow(GroupTooLargeError)
  })
  it('includes every key exactly once', () => {
    const groups = Array.from({ length: 23 }, (_, i) => ({ key: `k${i}`, instructions: [1 + (i % 4)] }))
    const keys = packGroups(groups, { fits: fits(9), maxGroups: 4 }).flatMap((t) => t.keys)
    expect(keys.sort()).toEqual(groups.map((g) => g.key).sort())
  })
})
