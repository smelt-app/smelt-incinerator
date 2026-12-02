import { describe, expect, it } from 'vitest'
import { describeError } from './rpc'

const coded = (...codes: string[]) => {
  let cause: unknown
  for (const code of [...codes].reverse()) {
    const e = Object.assign(new Error(code), { code, cause })
    cause = e
  }
  return cause
}

describe('describeError for Privacy Rings SDK errors', () => {
  it('turns a bare code chain into plain language', () => {
    const msg = describeError(coded('WALLET_SYNC', 'CLIENT_INDEXER', 'API_HTTP'))
    expect(msg).toMatch(/refused the request/)
    expect(msg).toContain('WALLET_SYNC → CLIENT_INDEXER → API_HTTP')
  })
  it('flags enclave verification failures', () => {
    expect(describeError(coded('CLIENT_PROVER', 'TEE_POLICY_EXPIRED'))).toMatch(/prover enclave/)
  })
  it('leaves ordinary errors alone', () => {
    expect(describeError(new Error('Transaction simulation failed: insufficient funds'))).not.toMatch(/Privacy Rings/)
  })
})
