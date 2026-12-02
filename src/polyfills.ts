import { Buffer } from 'buffer'

// web3.js 1.x and spl-token expect Node's Buffer in the browser. This module is
// imported first in main.tsx so it runs before any Solana code evaluates.
;(globalThis as unknown as { Buffer: typeof Buffer }).Buffer ??= Buffer
