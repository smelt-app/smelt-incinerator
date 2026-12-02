# Smelt

Solana wallet cleanup in the browser: see every wallet in one place, claim the rent locked in empty token accounts, burn spam, convert dust to SOL through Jupiter, and route claimed SOL into Helius' Privacy Rings. No sign-up, no login. Keys never leave the browser.

## What it does

- **Full sweep** (`/cleanup`): one pass over every signing wallet. Step 1 converts worthwhile dust to SOL through Jupiter. Step 2 burns junk, closes empty accounts to claim their rent (including the ones the swaps emptied) and revokes risky approvals, simulated against the state the swaps left. Then everything that came back is shielded once per wallet. A failed or unroutable swap is never burned instead.
- **One payout wallet (optional)**: before a sweep, "Send the SOL to" picks one wallet already in the app (watch-only included) to receive every swept wallet's proceeds. Closed accounts pay their rent straight to it, and each wallet's converted SOL is sent there in the same step-2 signing. A wSOL account that still holds SOL, NFT rent (Metaplex always refunds the owner) and a small fee reserve stay in their own wallet. Shielding then happens once, at the payout wallet. Default: each wallet keeps its own.
- **Configurable**: switches for each job (convert, close, burn junk, revoke, burn NFTs, shield), the dust and "not worth a swap" thresholds, and which unpriced tokens count as junk (scam-looking names, all, or never). Saved between visits. Protected tokens are never burned or converted.
- **Portfolio**: Home lists every token across all wallets, merged by mint, with a per-wallet split. Each wallet has a full overview: value, what a sweep would return, claimable rent, dust, junk, a safety score, Privacy Rings status, holdings, NFTs, risks and history.
- **Claim moments**: a sweep ends with the smelting-pot animation, and any claim can be shared on X. The post carries only the confirmed amount, never a wallet address or signature, and mentions `VITE_X_HANDLE` if set.
- **Real token icons**: SOL and wSOL use the Solana logo. Every other token, memecoins included, shows its own image: Jupiter's icon CDN first, then Helius' CDN copy, then the image in the token's metadata, retrying other IPFS gateways (and skipping a host that hangs for 6 s) before falling back to letters. Empty accounts get theirs from one Helius DAS batch lookup.
- **Navigation**: one nav area. Desktop has a sidebar (portfolio, pages, tools, then Settings and your connected wallet at the bottom); phones have a tab bar (Home, Sweep, Wallets, Activity, More). The portfolio switcher lists every wallet with its value.
- **Connecting wallets**: with `VITE_REOWN_PROJECT_ID` set, Connect opens the Reown modal (WalletConnect QR for phone wallets, plus every installed wallet). Without it, the built-in list of detected extensions is used.
- **Burn safety**: on the Burn page, "select all" only picks junk (worth under the dust threshold, or unpriced). Anything worth more can still be ticked by hand, but burning it asks again, lists what it would destroy and offers converting instead.
- **Swap rerouting**: if a swap's route fails its simulation (one of its DEXes rejects it), the app asks Jupiter for another route that avoids those DEXes and keeps to common intermediate tokens, up to twice.
- Watch-only wallets are shown everywhere but never sign.
- Links to X and the explorer always open in a new tab, so the app tab stays put.

## Run it

```powershell
npm install
copy .env.example .env    # then fill in .env yourself
npm run dev               # http://localhost:5173 (app + /api)
```

Production: `npm run build`, then `npm run serve` (serves `dist/` and `/api` on `PROXY_PORT`, default 8787).

**The server part is required.** The public mainnet RPC refuses requests that come from a browser (HTTP 403), and API keys must not be bundled into the page. `server/proxy.mjs` forwards `/api/rpc`, `/api/jup/*` and `/api/spr/*` with the keys added server-side. Static hosting alone will not work on mainnet.

| `.env` variable | What it does |
|---|---|
| `VITE_SOLANA_CLUSTER` | `mainnet-beta` or `devnet` |
| `HELIUS_API_KEY` | Turns on Privacy Rings, and is used as the RPC (with NFT/DAS support) when `RPC_URL` is empty |
| `RPC_URL` | Optional other RPC; overrides the Helius one |
| `JUPITER_API_KEY` | Optional; faster quotes (keyless is about 1 per second) |
| `ALLOWED_ORIGINS` | Other sites allowed to call `/api` (same origin is always allowed) |
| `VITE_X_HANDLE` | X handle "Share on X" mentions (no @). Empty = names Smelt instead |
| `VITE_APP_URL` | Public https link added to shared claims. Empty = no link |
| `VITE_REOWN_PROJECT_ID` | Free at dashboard.reown.com. Turns on the Reown connect modal. Public by design: add your site's domain to its allowlist there |
| `ALLOWED_HOSTS` | Extra host names the server answers to (e.g. a LAN IP with `vite --host`). Loopback is always allowed |

Checks: `npm run check` (typecheck, lint, tests, build).

### Test on a mainnet fork (no real SOL)

[Surfpool](https://github.com/solana-foundation/surfpool) runs a local copy of mainnet: real tokens, prices and Jupiter routes, fake SOL, and nothing ever reaches the real chain. Install it once (the Windows build goes in `%USERPROFILE%\.surfpool\bin`, or set `SURFPOOL_BIN`), then in three terminals:

```powershell
npm run fork        # starts the fork on 127.0.0.1:8899 (reads mainnet through your Helius key)
npm run fork:seed   # makes a test wallet with 10 fake SOL and junk to sweep (fork-test-wallet.local)
npm run dev:fork    # the app on http://localhost:5176, pointed at the fork
```

Import the key from `fork-test-wallet.local` as a keystore. Run `fork:seed` again to top it up. Privacy Rings is off on the fork, and explorer links open Solana Explorer on the local RPC.

## Security model

- Keystores are encrypted with your passphrase and stored only in this browser. Unlocked keys live in memory, lock automatically, and are wiped on lock.
- Extension wallets sign in the extension. Watch-only wallets can never sign.
- Every transaction is simulated before you sign. Nothing counts as claimed until it confirms on-chain.
- The proxy only forwards an allowlist of RPC methods (`getProgramAccounts` only for the two Privacy Rings programs) and the Jupiter and Privacy Rings paths the app uses, from the same origin.
- Protected tokens (shield icon in any token list, or Settings) are never burned or converted.

## Privacy Rings

Helius' Solana Privacy Rings is a zero-knowledge shielded pool (not ring signatures). SDK `@heliuslabs/spr@0.9.0-alpha`, loaded only when needed (its chunk is about 1.4 MB gzipped).

**How it is used:** with "Shield claims by default" on (the default), the SOL that comes back from a confirmed rent claim, sweep, burn or SOL dust conversion is deposited into the pool. The review dialog says so before you sign. A failed deposit never undoes the claim; it is reported as "claimed, not shielded".

**It only activates when all of these hold** (Privacy page checklist):
1. The server has `HELIUS_API_KEY`.
2. The wallet is a keystore. Shielded keys are derived from the wallet seed; extension wallets aren't supported here yet (the SDK builds version 1 transactions, and extension signing of those is untested).
3. You confirmed you hold a backup of that keystore. Shielded SOL can only be recovered with it.
4. The keystore is unlocked.
5. The one-time test passed on this network: deposit 0.002 SOL, see it arrive privately, withdraw it back.

Small amounts (under 0.001 SOL) are not shielded, and 0.003 SOL always stays in the wallet for fees.

**What it hides and what it doesn't:**
- Hidden: how much you hold inside the pool, and amounts moved inside it.
- Public: each deposit (your wallet and the amount) and each withdrawal (the recipient and the amount). Your wallet signs and pays its own withdrawals, which links them to you. Helius' indexer and prover see your requests.

## What has been tested

- **Unit tests (103):** the proxy (allowlist, origin check, key injection, Privacy Rings routes and prover session headers), confirmation polling, transaction packing, classification, keystore, CSV, shield gating, SDK error messages, the sweep planner (what is converted, burned, closed and revoked, protected tokens, the unpriced rule), holdings aggregation, share text, the full-sweep store (blocked signer, bonus-only finish, planning failure), icon URL handling, the proxy hardening (Host check, no-Origin POSTs, batch limit), the payout wallet (rent goes to it, wSOL never does, recovered SOL counts forwarded rent, fee reserve) swap rerouting (a failed route is retried avoiding its DEXes, and the first error is kept if nothing else works) and other bug fixes (pNFT burns, wSOL rent, hidden balances, memecoin prices).
- **On devnet, real transactions** (throwaway keystore, 2026-12-02):
  - Privacy Rings round trip: 0.002 SOL deposit and withdrawal, both finalized. Total cost 0.000015 SOL in fees.
  - Full sweep, step 2: one transaction closed 3 empty accounts, burned and closed a junk token, and revoked an approval on a token that was kept. The sweep correctly dropped the revoke on the burned token.
  - Shielding after the sweep: the 0.00302 SOL it returned was deposited into Privacy Rings automatically, 3 s later.
  - The pot animation, Share on X, the Customize panel (saved choices, unpriced rule) and the wallet overview, checked in the browser.
- **On a Surfpool mainnet fork** (2026-12-02):
  - Full sweep, both steps: two real Jupiter routes swapped BONK and WIF to SOL, then one transaction burned JUP, closed the USDT, BONK and WIF accounts and revoked a USDC approval. On-chain: SOL up 0.0185, USDC kept, approval gone.
  - Payout wallet: the same sweep sending everything to a watch-only wallet with 0 SOL. It received 0.008659 SOL (rent plus converted SOL, matching the app), and the source wallet changed by its fees only. In that run the BONK swap failed (program error 0x1558 on a Bonkswap → Scorch → Meteora route) and BONK was correctly left alone, not burned. With rerouting added, the same BONK converted on the next try (Whirlpool), and the $25 USDC burn warning was checked without burning.
- **Reown modal:** opened in the app with a placeholder project ID (Smelt's colours, WalletConnect QR entry). Connecting a real wallet through it is untested until a project ID is set.
- **Token icons:** the icon component, rendered in the app with live Jupiter data, showed BONK, Fartcoin and PNUT (two pump.fun coins), the Solana logo, a broken URL falling through to the next source, and letters when there is no image. Icons that come only from Helius DAS (tokens Jupiter doesn't list, and empty accounts) are untested, because the dev server runs on devnet.
- **Bug found and fixed by the devnet run:** unlocking a keystore wiped the private key it had just decrypted. web3.js keeps a reference to the decrypted bytes, and the app zeroed them, so no keystore could ever sign or shield. A regression test now covers it.
- **Not yet tested:**
  - step 1 of the sweep on real mainnet (it has run on the fork only);
  - extension-wallet and WalletConnect signing, and cNFT and pNFT burns;
  - anything on mainnet with real funds. Whether mainnet accepts the Privacy Rings SDK's version 1 transactions is unconfirmed (devnet does).
- **Known limit:** locking a keystore clears the session's reference to the key, but the extra in-memory wipe does nothing (web3.js hands back a copy of the secret).
- **Seen once, cause unknown:** while a wallet with about 1,000 token accounts was scanning, the page stopped repainting for several seconds.
