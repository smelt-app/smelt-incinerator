import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, XCircle } from 'lucide-react'
import { defaultSettings, useSettings, USDC_MINT, WSOL_MINT, type PriorityLevel, setSweep } from '../store/settings'
import { useActivity } from '../store/activity'
import { useSnapshots } from '../store/snapshots'
import { useScans } from '../store/scans'
import { useWallets } from '../store/wallets'
import { Badge, Button, Checkbox, Note, PageHeader, Segmented } from '../components/ui'
import { cx } from '../components/cx'
import { ConfirmDialog } from '../components/Dialog'
import { toast } from '../components/toast'
import { hasDas } from '../lib/solana/rpc'
import { usePrivacy } from '../store/privacy'
import { blocksBrowsers, env, isProxyRpc } from '../config/env'
import { useIsPublicRpc } from '../hooks/useRpcInfo'
import { describeError } from '../lib/solana/rpc'
import { Connection } from '@solana/web3.js'

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="grid gap-4 border-b border-line py-7 first:pt-0 last:border-b-0 md:grid-cols-[260px_1fr] md:gap-10">
      <div>
        <h2 className="text-sm font-medium">{title}</h2>
        {description && <p className="mt-1 text-xs leading-relaxed text-muted">{description}</p>}
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  )
}

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <div className="text-[13px]">{label}</div>
        {hint && <div className="mt-0.5 text-xs leading-relaxed text-faint">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

function NumberInput({ value, onChange, min, max, step, suffix, prefix }: { value: number; onChange: (v: number) => void; min: number; max: number; step: number; suffix?: string; prefix?: string }) {
  return (
    <div className="flex h-9 w-36 items-center rounded-md border border-line bg-bg px-3 focus-within:border-accent/60">
      {prefix && <span className="mr-1 text-xs text-faint">{prefix}</span>}
      <input
        type="number"
        className="num w-full bg-transparent text-sm outline-none"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const v = Number(e.target.value)
          if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)))
        }}
      />
      {suffix && <span className="ml-1 text-xs text-faint">{suffix}</span>}
    </div>
  )
}

type RpcTest = { ok: boolean; latency?: number; das?: boolean; version?: string; error?: string }

export default function Settings() {
  const s = useSettings()
  const priv = usePrivacy()
  const publicRpc = useIsPublicRpc()
  const [rpcDraft, setRpcDraft] = useState(s.rpcUrl)
  const [test, setTest] = useState<RpcTest | null>(null)
  const [testing, setTesting] = useState(false)
  const [wipe, setWipe] = useState<'history' | 'all' | null>(null)

  const testRpc = async (url: string) => {
    setTesting(true)
    setTest(null)
    try {
      new URL(url)
      if (blocksBrowsers(url)) throw new Error('The public mainnet RPC refuses requests from browsers. Use the app default (its server-side proxy) or your own RPC URL.')
      const t0 = performance.now()
      const v = await new Connection(url, 'confirmed').getVersion()
      const latency = Math.round(performance.now() - t0)
      const das = await hasDas(url).catch(() => false)
      setTest({ ok: true, latency, das, version: v['solana-core'] })
    } catch (e) {
      setTest({ ok: false, error: e instanceof TypeError ? 'Not a valid URL.' : describeError(e) })
    } finally {
      setTesting(false)
    }
  }

  const saveRpc = () => {
    s.set({ rpcUrl: rpcDraft.trim() })
    const all = useWallets.getState().wallets.map((w) => w.address)
    void useScans.getState().scan(all)
    toast.ok('RPC updated', 'Rescanning wallets with the new endpoint.')
  }

  return (
    <div>
      <PageHeader title="Settings" description="Stored in this browser only." />
      <div className="panel px-5 py-7 sm:px-7">
        <Section title="Appearance" description="Theme and how values are displayed.">
          <Field label="Theme">
            <Segmented value={s.theme} onChange={(theme) => s.set({ theme })} options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'system', label: 'System' }]} />
          </Field>
          <Field label="Currency display" hint="Values are priced in USD; SOL mode divides by the live SOL price.">
            <Segmented value={s.currency} onChange={(currency) => s.set({ currency })} options={[{ value: 'USD', label: 'USD' }, { value: 'SOL', label: 'SOL' }]} />
          </Field>
          <Field label="Hide balances" hint="Masks values on screen, useful when sharing your screen.">
            <Checkbox checked={s.hideBalances} onChange={(hideBalances) => s.set({ hideBalances })} label="Hide balances" />
          </Field>
        </Section>

        <Section title="Network" description={`Cluster: ${env.cluster}. A DAS-capable RPC (for example Helius or Triton) is needed for compressed NFTs and is much faster than the public endpoint.`}>
          <div className="space-y-2">
            <div className="text-[13px]">RPC endpoint</div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input className="input font-mono text-xs" spellCheck={false} value={rpcDraft} onChange={(e) => { setRpcDraft(e.target.value); setTest(null) }} />
              <Button loading={testing} onClick={() => void testRpc(rpcDraft.trim())}>
                Test
              </Button>
              <Button variant="primary" disabled={rpcDraft.trim() === s.rpcUrl || !test?.ok} onClick={saveRpc}>
                Save
              </Button>
            </div>
            {test && (
              <div className={cx('flex flex-wrap items-center gap-2 text-xs', test.ok ? 'text-muted' : 'text-danger')}>
                {test.ok ? <CheckCircle2 size={13} className="text-ok" /> : <XCircle size={13} />}
                {test.ok ? (
                  <>
                    Connected · {test.latency} ms · v{test.version}
                    {test.das ? <Badge tone="ok">DAS supported</Badge> : <Badge>No DAS</Badge>}
                  </>
                ) : (
                  test.error
                )}
              </div>
            )}
            <div className="flex gap-3 text-xs">
              <button className="text-faint hover:text-fg" onClick={() => { setRpcDraft(env.defaultRpcUrl); setTest(null) }}>
                Use app default
              </button>
              {env.cluster === 'devnet' && (
                <button className="text-faint hover:text-fg" onClick={() => { setRpcDraft(env.publicRpcUrl); setTest(null) }}>
                  Use public RPC
                </button>
              )}
            </div>
            <Note>
              {isProxyRpc(s.rpcUrl)
                ? "The app default sends RPC calls through this app's own server, which forwards them to RPC_URL (kept server-side) or the public RPC."
                : 'A custom URL is stored in this browser and requests go straight from your browser to it. If it contains an API key, prefer a domain-restricted key, or set RPC_URL on the server and use the app default.'}
              {publicRpc && ' Requests currently end up on the public RPC.'}
            </Note>
          </div>
          <Field label="Priority fee" hint="Higher levels confirm faster when the network is busy. Based on recent fees for the accounts involved.">
            <Segmented
              size="sm"
              value={s.priority}
              onChange={(priority: PriorityLevel) => s.set({ priority })}
              options={[{ value: 'none', label: 'None' }, { value: 'low', label: 'Low' }, { value: 'medium', label: 'Med' }, { value: 'high', label: 'High' }, { value: 'custom', label: 'Custom' }]}
            />
          </Field>
          {s.priority === 'custom' && (
            <Field label="Custom priority" hint="Micro-lamports per compute unit.">
              <NumberInput value={s.customMicroLamports} onChange={(customMicroLamports) => s.set({ customMicroLamports })} min={0} max={10_000_000} step={1000} suffix="µL" />
            </Field>
          )}
          <Field label="Max priority fee per transaction" hint="A hard cap, whatever the network conditions.">
            <NumberInput value={s.maxPriorityLamports / 1e9} onChange={(v) => s.set({ maxPriorityLamports: Math.round(v * 1e9) })} min={0} max={0.05} step={0.0001} suffix="SOL" />
          </Field>
        </Section>

        <Section title="Full sweep" description="What a full sweep picks by default. Also editable under Customize on the sweep page. You always review before signing.">
          <Field label="Convert dust to SOL" hint="Through Jupiter (mainnet only).">
            <Checkbox checked={s.sweep.convert} onChange={(v) => setSweep({ convert: v })} label="Convert dust to SOL" />
          </Field>
          <Field label="Close empty accounts">
            <Checkbox checked={s.sweep.empty} onChange={(v) => setSweep({ empty: v })} label="Close empty accounts" />
          </Field>
          <Field label="Burn junk" hint="Balances worth less than a swap costs.">
            <Checkbox checked={s.sweep.burn} onChange={(v) => setSweep({ burn: v })} label="Burn junk" />
          </Field>
          <Field label="Revoke approvals">
            <Checkbox checked={s.sweep.revoke} onChange={(v) => setSweep({ revoke: v })} label="Revoke approvals" />
          </Field>
          <Field label="Burn NFTs" hint="Every NFT that isn't protected.">
            <Checkbox checked={s.sweep.nfts} onChange={(v) => setSweep({ nfts: v })} label="Burn NFTs" />
          </Field>
        </Section>

        <Section title="Dust" description="What counts as dust, and how it converts.">
          <Field label="Dust threshold" hint="Balances below this value are treated as dust.">
            <NumberInput value={s.dustThresholdUsd} onChange={(dustThresholdUsd) => s.set({ dustThresholdUsd })} min={0.01} max={100} step={0.5} prefix="$" />
          </Field>
          <Field label="Minimum to convert" hint="Below this, fees exceed the value and the balance is flagged uneconomical.">
            <NumberInput value={s.minConvertUsd} onChange={(minConvertUsd) => s.set({ minConvertUsd })} min={0} max={10} step={0.01} prefix="$" />
          </Field>
          <Field label="Default conversion asset">
            <Segmented value={s.dustTarget} onChange={(dustTarget) => s.set({ dustTarget })} options={[{ value: WSOL_MINT, label: 'SOL' }, { value: USDC_MINT, label: 'USDC' }]} />
          </Field>
          <Field label="Default slippage">
            <Segmented value={String(s.slippageBps)} onChange={(v) => s.set({ slippageBps: Number(v) })} options={['50', '100', '300'].map((v) => ({ value: v, label: `${Number(v) / 100}%` }))} />
          </Field>
        </Section>

        <Section title="Wallets & keys" description="Keystores are encrypted at rest and decrypted only in this tab.">
          <Field label="Auto-lock keystores" hint="Wipes decrypted keys from memory after inactivity.">
            <NumberInput value={s.autoLockMinutes} onChange={(autoLockMinutes) => s.set({ autoLockMinutes })} min={1} max={240} step={1} suffix="min" />
          </Field>
          <Field label="Manage wallets">
            <Link to="/wallets">
              <Button size="sm">Open Wallets</Button>
            </Link>
          </Field>
        </Section>

        <Section title="Privacy" description="What this app keeps about you, all of it in this browser.">
          <Field label="Record portfolio history" hint="Saves a value snapshot after each scan to draw the history chart.">
            <Checkbox checked={s.recordSnapshots} onChange={(recordSnapshots) => s.set({ recordSnapshots })} label="Record portfolio history" />
          </Field>
          <Field label="Clear history" hint="Deletes activity and value snapshots. Wallets stay.">
            <Button size="sm" variant="danger" onClick={() => setWipe('history')}>
              Clear
            </Button>
          </Field>
        </Section>

        <Section title="Privacy Rings" description="Helius' shielded pool. Proofs are made in Helius' attested enclave (remote prover).">
          <Field label="Shield claims by default" hint="Claimed rent and SOL from dust go into Privacy Rings after they confirm, once setup is complete.">
            <Checkbox checked={priv.shieldByDefault} onChange={priv.setShieldByDefault} label="Shield claims by default" />
          </Field>
          <Field label="Setup" hint={priv.verified[env.cluster] ? 'Test passed on this network.' : 'Not tested on this network yet.'}>
            <Link to="/privacy">
              <Button size="sm">Open Privacy</Button>
            </Link>
          </Field>
        </Section>

        <Section title="Reset">
          <Field label="Reset settings" hint="Restores defaults. Wallets and history are kept.">
            <Button size="sm" onClick={() => { s.reset(); setRpcDraft(defaultSettings.rpcUrl); toast.ok('Settings reset') }}>
              Reset
            </Button>
          </Field>
          <Field label="Remove all local data" hint="Removes wallets, encrypted keystores, history and settings from this browser.">
            <Button size="sm" variant="danger" onClick={() => setWipe('all')}>
              Remove everything
            </Button>
          </Field>
        </Section>
      </div>

      <ConfirmDialog
        open={wipe !== null}
        onOpenChange={(o) => !o && setWipe(null)}
        danger
        title={wipe === 'all' ? 'Remove all local data?' : 'Clear history?'}
        confirmLabel={wipe === 'all' ? 'Remove everything' : 'Clear history'}
        body={
          wipe === 'all'
            ? 'Every wallet, encrypted keystore, activity entry, snapshot and setting is deleted from this browser. Nothing on-chain changes. Make sure you have your key files before continuing.'
            : 'Activity entries and value snapshots are deleted from this browser. This cannot be undone.'
        }
        onConfirm={() => {
          useActivity.getState().clear()
          useSnapshots.getState().clear()
          if (wipe === 'all') {
            for (const k of ['inc.wallets', 'inc.settings', 'inc.activity', 'inc.snapshots']) localStorage.removeItem(k)
            location.assign('/')
          } else toast.ok('History cleared')
        }}
      />
    </div>
  )
}
