<p align="center">
  <img src=".github/banner.png" alt="Smelt" width="100%" />
</p>

<p align="center">
  <b>Melt your Solana wallets down to SOL.</b><br />
  Claim locked rent, convert dust, burn spam and revoke risky approvals across every wallet you own, in one sweep.
</p>

<p align="center">
  No sign-up · No login · Keys never leave your browser · Every transaction simulated before you sign
</p>

<p align="center">
  <a href="https://smelt.cc"><b>smelt.cc</b></a> · <a href="https://x.com/smeltdotcc">@smeltdotcc</a>
</p>

---

## Why

Every token you have ever touched on Solana left a **token account** in your wallet, and each one locks about **0.00204 SOL** of rent. Airdropped spam, dead memecoins and swapped-out tokens pile up as:

- **Empty accounts**, whose rent you can claim back by closing them.
- **Dust**, small balances worth something but too small to bother swapping by hand.
- **Junk and spam**, which is worthless and clutters every wallet view.
- **Old approvals**, which let a program move your tokens long after you stopped using it.

A wallet with 200 dead accounts is holding about 0.4 SOL hostage. Smelt finds all of it, across all your wallets, and gets it back in a couple of signatures.

## Features

### Full sweep
One pass over every wallet that can sign:

1. **Convert**: worthwhile dust is swapped to SOL through Jupiter.
2. **Clean**: junk is burned and empty accounts are closed to claim their rent, including the accounts the swaps just emptied. Risky approvals are revoked.
3. **Shield** (optional): the SOL that came back goes into Helius' Privacy Rings.

Step 2 is simulated against the state step 1 left behind. A swap that fails or can't be routed is **never burned instead**.

### Send everything to one wallet (optional)
Sweeping several wallets? Pick one payout wallet (watch-only works too) and every wallet's proceeds land there:
- Closed accounts pay their rent straight to it.
- Converted SOL is transferred over in the same signing.

By default each wallet keeps its own.

### Portfolio
- Every token across all your wallets, merged by mint, with a per-wallet split and real token icons.
- A per-wallet overview: value, what a sweep would return, claimable rent, dust, junk, a safety score, NFTs, risks and history.
- Watch-only wallets show everywhere but can never sign.

### Tools
| Page | What it does |
|---|---|
| **Claim rent** | Close empty token accounts and get their rent back |
| **Burn** | Burn spam tokens and NFTs, closing their accounts too |
| **Dust** | Convert small balances to SOL through Jupiter, with automatic rerouting if a route fails |
| **Security** | Find and revoke token approvals (delegates) |
| **Privacy** | Shield claimed SOL in Helius' Privacy Rings and see what your wallets expose |
| **Activity** | Every claim, swap and burn, with explorer links and CSV export |

### Built to not destroy things you care about
- **Protected tokens** (shield icon in any list, or Settings) are never burned or converted.
- **"Select all" on Burn only picks junk** (unpriced, or worth less than your dust threshold). Burning anything with real value asks again and offers converting it instead.
- **Every transaction is simulated** before you're asked to sign, and the review shows exactly what each one does.
- **Nothing counts as claimed until it confirms on-chain.**

### Claim moments
A finished sweep plays the smelting-pot animation. Any claim can be shared on X, and the post shows only the confirmed amount, never a wallet address or signature.

## How your keys are handled

| Wallet type | How it signs |
|---|---|
| **Extension or phone wallet** (Phantom, Solflare, Backpack… or any wallet through WalletConnect) | Signs in the wallet itself. Smelt never sees the key |
| **Keystore** (imported private key) | Encrypted with your passphrase and stored only in this browser. Unlocked keys live in memory, lock automatically and are wiped on lock |
| **Watch-only** | Can't sign, ever |

Smelt has no backend database and no accounts. The small server in this repo only forwards RPC, Jupiter and Privacy Rings requests with API keys added server-side (see [Architecture](#architecture)).

## Quick start

Requires **Node 20+**.

```powershell
npm install
copy .env.example .env    # then fill in .env (see below)
npm run dev               # http://localhost:5173
```

Production:

```powershell
npm run build
npm run serve             # serves dist/ and /api on PROXY_PORT (default 8787)
```

> **The server is required on mainnet.** The public mainnet RPC refuses browser requests (HTTP 403), and API keys must never be bundled into the page. Static hosting alone won't work.

### Configuration

Copy `.env.example` to `.env`. `VITE_` values are bundled into the page, so they must be public. Everything else stays on the server.

| Variable | Required | What it does |
|---|---|---|
| `VITE_SOLANA_CLUSTER` | yes | `mainnet-beta` or `devnet` |
| `HELIUS_API_KEY` | yes* | RPC with NFT/DAS support, and turns on Privacy Rings. Free at [helius.dev](https://dashboard.helius.dev) |
| `RPC_URL` | no | Another DAS-capable RPC. Overrides the Helius one (*then the Helius key is only needed for Privacy Rings) |
| `JUPITER_API_KEY` | no | Faster swap quotes. Keyless works at about 1 quote per second |
| `VITE_REOWN_PROJECT_ID` | no | Turns on the Reown connect modal (WalletConnect QR for phone wallets). Free at [dashboard.reown.com](https://dashboard.reown.com); add your domain to its allowlist |
| `VITE_X_HANDLE` | no | X handle that "Share on X" mentions (no @) |
| `VITE_APP_URL` | no | Public link added to shared claims |
| `ALLOWED_ORIGINS` | no | Other sites allowed to call `/api` (same origin is always allowed) |
| `ALLOWED_HOSTS` | no | Extra host names the server answers to, e.g. your domain or a LAN IP |
| `PROXY_PORT` | no | Server port, default 8787 |

## Architecture

```
Browser (React app)                         server/proxy.mjs
┌──────────────────────────────┐            ┌────────────────────────────┐
│ Scan wallets → plan sweep    │  /api/rpc  │ RPC (Helius or RPC_URL)    │
│ Simulate every transaction   │ ─────────► │ allowlisted methods only   │
│ Sign: wallet / keystore      │  /api/jup  │ Jupiter (+ API key)        │
│ Send + confirm on-chain      │  /api/spr  │ Privacy Rings (+ API key)  │
└──────────────────────────────┘            └────────────────────────────┘
```

- **Frontend**: Vite, React 19, TypeScript, Tailwind v4, zustand, react-router.
- **Solana**: `@solana/web3.js`, `@solana/spl-token`, wallet-adapter and Reown AppKit, Metaplex Umi (NFT and cNFT burns), Jupiter swap API, Helius DAS, Helius Privacy Rings SDK.
- **Proxy hardening**: an allowlist of RPC methods and paths, an Origin and Host check, and a batch-size limit. Keys are added server-side and never reach the browser.

```
src/
  pages/        one file per page (Cleanup = full sweep, Dust, Incinerator = burn, …)
  features/     page sections: sweep flow, wallets, activity, privacy, overview
  lib/          sweep planner, Jupiter, classification, keystore, Solana builders and pipeline
  store/        zustand stores (wallets, settings, execution, activity…)
server/         the API proxy and its tests
scripts/        mainnet-fork helpers
```

## Privacy Rings

[Helius' Solana Privacy Rings](https://www.helius.dev) is a zero-knowledge shielded pool. With "Shield claims by default" on, the SOL that comes back from a confirmed claim, sweep, burn or dust conversion is deposited into the pool. The review dialog says so before you sign.

It only activates when **all** of these hold (the Privacy page shows a checklist):
1. The server has `HELIUS_API_KEY`.
2. The wallet is a keystore (shielded keys are derived from the wallet seed).
3. You confirmed you have a backup of that keystore. Shielded SOL can only be recovered with it.
4. The keystore is unlocked.
5. A one-time test passed on this network: deposit 0.002 SOL and withdraw it back.

**What it hides:** your balance inside the pool and amounts moved inside it.
**What stays public:** each deposit (wallet and amount) and each withdrawal (recipient and amount).

A failed deposit never undoes the claim; it is reported as "claimed, not shielded". Amounts under 0.001 SOL aren't shielded, and 0.003 SOL always stays in the wallet for fees.

## Development

```powershell
npm run check       # typecheck, lint (oxlint), 103 unit tests (vitest), production build
```

### Test against a mainnet fork (no real SOL)

[Surfpool](https://github.com/solana-foundation/surfpool) runs a local copy of mainnet: real tokens, prices and Jupiter routes, but fake SOL. Nothing reaches the real chain.

```powershell
npm run fork        # fork on 127.0.0.1:8899 (reads mainnet through your Helius key)
npm run fork:seed   # test wallet with 10 fake SOL and junk to sweep (saved to fork-test-wallet.local)
npm run dev:fork    # the app on http://localhost:5176, pointed at the fork
```

Import the key from `fork-test-wallet.local` as a keystore. Privacy Rings is off on the fork.

## Status

Smelt is in **beta**. What has been verified:

- **103 unit tests**: the proxy, the sweep planner, the payout wallet, swap rerouting, transaction packing, the keystore, classification and more.
- **Mainnet fork**: full sweeps with real Jupiter routes (BONK and WIF → SOL), burns, account closes, approval revokes, sending proceeds to a single payout wallet, and the burn-value warning.
- **Devnet, real transactions**: a full sweep in one transaction, automatic shielding afterwards, and a Privacy Rings deposit and withdrawal round trip.

Not yet verified with real funds on mainnet: sweeps, Privacy Rings (mainnet support for its version 1 transactions is unconfirmed), WalletConnect and extension-wallet signing, and cNFT and pNFT burns. **Start with a small wallet.**

## Disclaimer

Smelt is provided as-is. Burning and closing are permanent, and swaps are subject to market prices and slippage. Always read the review before you sign. Nothing here is financial advice.
