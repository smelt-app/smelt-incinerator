import { useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { CountUp } from './ui'
import { useCelebration, type Moment } from './celebrationStore'
import { formatFiat, formatSol, LAMPORTS_PER_SOL } from '../lib/format'
import { claimText, shareUrl } from '../lib/share'

const COLORS = ['#8bfca6', '#58f07c', '#50e870', '#2fb457', '#d9ffe3']

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  max: number
  size: number
  color: string
  kind: 'ember' | 'spark'
  sway: number
}

/**
 * Rising embers plus a radial spark burst, drawn additively so overlaps glow.
 * `originY` is the burst centre as a fraction of the viewport height; `delay`
 * holds the burst back by that many frames (the pot waits for its items).
 */
function EmberCanvas({ originY = 0.5, delay = 0 }: { originY?: number; delay?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const ctx = el.getContext('2d')
    if (!ctx) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const resize = () => {
      el.width = window.innerWidth * dpr
      el.height = window.innerHeight * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)
    const cx = window.innerWidth / 2
    const cy = window.innerHeight * originY
    const ps: Particle[] = []
    const rnd = (a: number, b: number) => a + Math.random() * (b - a)
    let spawned = 0
    let raf = 0
    let frame = 0
    const tick = () => {
      frame++
      const t0 = frame - delay
      if (t0 === 1) {
        for (let i = 0; i < 90; i++) {
          const a = rnd(0, Math.PI * 2)
          const v = rnd(3, 11)
          ps.push({ x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2, life: 0, max: rnd(40, 75), size: rnd(1, 2.6), color: COLORS[i % COLORS.length], kind: 'spark', sway: 0 })
        }
      }
      // Embers keep rising from the source for the first second.
      if (t0 > 0 && t0 < 70 && spawned < 160) {
        for (let k = 0; k < 3; k++, spawned++) {
          ps.push({ x: cx + rnd(-140, 140), y: cy + rnd(delay ? 0 : 40, delay ? 60 : 160), vx: rnd(-0.4, 0.4), vy: rnd(-3.2, -1.2), life: 0, max: rnd(60, 120), size: rnd(1.5, 4), color: COLORS[(spawned + k) % COLORS.length], kind: 'ember', sway: rnd(0, Math.PI * 2) })
        }
      }
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight)
      ctx.globalCompositeOperation = 'lighter'
      for (let i = ps.length - 1; i >= 0; i--) {
        const p = ps[i]
        p.life++
        if (p.life > p.max) {
          ps.splice(i, 1)
          continue
        }
        if (p.kind === 'spark') {
          p.vx *= 0.955
          p.vy = p.vy * 0.955 + 0.12
        } else {
          p.sway += 0.08
          p.vx += Math.sin(p.sway) * 0.05
        }
        p.x += p.vx
        p.y += p.vy
        const t = 1 - p.life / p.max
        const flicker = p.kind === 'ember' ? 0.7 + Math.random() * 0.3 : 1
        ctx.globalAlpha = Math.max(0, t * flicker)
        ctx.fillStyle = p.color
        ctx.shadowColor = p.color
        ctx.shadowBlur = p.kind === 'ember' ? 12 : 6
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.size * (p.kind === 'ember' ? t + 0.3 : 1), 0, Math.PI * 2)
        ctx.fill()
      }
      if (ps.length || t0 < 70) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
    }
  }, [originY, delay])
  return <canvas ref={canvas} className="pointer-events-none absolute inset-0 size-full" aria-hidden />
}

/** Milliseconds until the flying items reach the pot and the flames erupt. */
const POT_FLARE_MS = 1300

/** Stable pseudo-random 0..1 per (item, channel), so a render never reshuffles the items. */
const jitter = (i: number, k: number) => {
  const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453
  return x - Math.floor(x)
}

/** Coins and junk tokens that fly in from around the screen and drop into the pot. */
function FlyingItems({ count }: { count: number }) {
  const items = useMemo(() => {
    const n = Math.min(14, Math.max(6, count))
    return Array.from({ length: n }, (_, i) => {
      const angle = (i / n) * Math.PI * 2 + jitter(i, 0) * 0.5
      const r = 0.42 + jitter(i, 1) * 0.12
      return {
        sx: `${Math.cos(angle) * r * 100}vw`,
        sy: `${Math.min(-8, Math.sin(angle) * r * 90 - 18)}vh`,
        rot: `${Math.round((jitter(i, 2) - 0.5) * 540)}deg`,
        delay: Math.round((i / n) * 700 + jitter(i, 3) * 120),
        size: 22 + Math.round(jitter(i, 4) * 14),
        coin: i % 3 !== 2,
      }
    })
  }, [count])
  return (
    <>
      {items.map((it, i) => (
        <span
          key={i}
          aria-hidden
          className="absolute left-1/2 top-[34px] -ml-3 flex items-center justify-center rounded-full"
          style={
            {
              '--sx': it.sx,
              '--sy': it.sy,
              '--rot': it.rot,
              width: it.size,
              height: it.size,
              animation: `pot-fly 640ms ${it.delay}ms cubic-bezier(.55,0,.75,.4) both`,
              background: it.coin ? 'radial-gradient(circle at 35% 30%, #d9ffe3, #58f07c 45%, #1f7a3a)' : 'radial-gradient(circle at 35% 30%, #e7e7e7, #8a8f99 55%, #3b3f46)',
              boxShadow: it.coin ? '0 0 18px rgb(88 240 124 / .55)' : '0 0 10px rgb(255 255 255 / .15)',
            } as React.CSSProperties
          }
        >
          <span className="text-[10px] font-bold text-black/60">{it.coin ? '◎' : '×'}</span>
        </span>
      ))}
    </>
  )
}

/** The smelting pot: a footed bowl whose flames erupt once everything has dropped in. */
function Pot() {
  const flare = `${POT_FLARE_MS}ms`
  return (
    <div className="relative mx-auto h-[150px] w-[200px]" style={{ animation: 'pot-in 420ms cubic-bezier(.34,1.56,.64,1) both' }}>
      <div className="absolute left-1/2 top-2 size-44 -translate-x-1/2 rounded-full bg-accent/30 blur-3xl" style={{ animation: `pot-glow 900ms ${flare} ease-out both` }} />
      <svg viewBox="0 0 200 150" className="relative size-full overflow-visible" aria-hidden>
        <defs>
          <linearGradient id="pot-body" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#2c3430" />
            <stop offset="1" stopColor="#0d1210" />
          </linearGradient>
          <linearGradient id="pot-rim" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#1f2a24" />
            <stop offset="0.5" stopColor="#58f07c" stopOpacity="0.55" />
            <stop offset="1" stopColor="#1f2a24" />
          </linearGradient>
          <linearGradient id="flame-a" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0" stopColor="#2fb457" />
            <stop offset="0.6" stopColor="#58f07c" />
            <stop offset="1" stopColor="#d9ffe3" stopOpacity="0.9" />
          </linearGradient>
          <linearGradient id="flame-b" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0" stopColor="#58f07c" />
            <stop offset="1" stopColor="#ffffff" />
          </linearGradient>
        </defs>
        {/* Flames sit behind the rim so they rise out of the bowl. */}
        <g style={{ transformOrigin: '100px 64px', animation: `pot-flame 520ms ${flare} cubic-bezier(.2,.9,.3,1.2) both` }}>
          <g style={{ transformOrigin: '100px 64px', animation: `pot-lick 900ms calc(${flare} + 520ms) ease-in-out infinite` }}>
            <path d="M58 66 C52 40 70 30 66 6 C84 22 92 40 88 66 Z" fill="url(#flame-a)" opacity="0.85" />
            <path d="M112 66 C108 44 124 36 134 10 C146 34 146 52 142 66 Z" fill="url(#flame-a)" opacity="0.85" />
            <path d="M76 66 C70 34 96 26 100 -14 C116 20 132 38 124 66 Z" fill="url(#flame-a)" />
            <path d="M90 66 C88 46 100 38 102 16 C112 36 118 50 112 66 Z" fill="url(#flame-b)" opacity="0.9" />
          </g>
        </g>
        <g style={{ transformOrigin: '100px 110px', animation: `pot-gulp 380ms calc(${flare} - 120ms) ease-out both` }}>
          {/* legs */}
          <path d="M62 112 L48 146" stroke="#25302a" strokeWidth="7" strokeLinecap="round" />
          <path d="M138 112 L152 146" stroke="#25302a" strokeWidth="7" strokeLinecap="round" />
          <path d="M100 118 L100 148" stroke="#1b2420" strokeWidth="7" strokeLinecap="round" />
          {/* bowl */}
          <path d="M28 66 H172 C170 104 140 124 100 124 C60 124 30 104 28 66 Z" fill="url(#pot-body)" />
          <path d="M40 88 C60 98 140 98 160 88" stroke="#58f07c" strokeOpacity="0.25" strokeWidth="2" fill="none" />
          {/* rim */}
          <ellipse cx="100" cy="66" rx="74" ry="11" fill="url(#pot-rim)" />
          <ellipse cx="100" cy="64" rx="66" ry="7" fill="#050806" />
          <ellipse cx="100" cy="64" rx="60" ry="5" fill="#58f07c" opacity="0.35" style={{ animation: `pot-glow 700ms ${flare} ease-out both` }} />
        </g>
      </svg>
    </div>
  )
}

function ShareActions({ m, usd, onClose }: { m: Moment; usd: number | null; onClose: () => void }) {
  const text = claimText({ kind: m.verb ?? 'rent', lamports: m.lamports, usd, items: m.items })
  return (
    <div className="pointer-events-auto mt-6 flex items-center gap-2 animate-rise" style={{ animationDelay: m.variant === 'pot' ? `${POT_FLARE_MS + 500}ms` : '520ms' }}>
      <a
        href={shareUrl(text)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex h-10 items-center gap-2 rounded-full bg-fg px-4 text-sm font-medium text-bg transition hover:opacity-90"
      >
        <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden>
          <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
        </svg>
        Share on X
      </a>
      <button onClick={onClose} className="inline-flex h-10 items-center gap-1.5 rounded-full border border-line px-4 text-sm text-muted transition hover:text-fg">
        <X size={14} /> Close
      </button>
    </div>
  )
}

/**
 * Full-screen moment shown when a claim confirms on-chain. Dismisses itself
 * after a while unless the pointer is on it; click outside or Close to dismiss.
 */
export function Celebration() {
  const moment = useCelebration((s) => s.moment)
  const clear = useCelebration((s) => s.clear)
  const [hover, setHover] = useState(false)
  const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

  useEffect(() => {
    if (!moment || hover) return
    const t = setTimeout(clear, moment.variant === 'pot' ? 9000 : 7000)
    return () => clearTimeout(t)
  }, [moment, hover, clear])

  useEffect(() => {
    if (!moment) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && clear()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [moment, clear])

  if (!moment) return null
  const usd = moment.solPriceUsd ? (moment.lamports / LAMPORTS_PER_SOL) * moment.solPriceUsd : null
  const pot = moment.variant === 'pot'
  // Text waits for the pot's flare; the ember variant starts right away.
  const at = (ms: number) => ({ animationDelay: `${(pot && !reduced ? POT_FLARE_MS : 0) + ms}ms` })

  return (
    <div key={moment.id} className="fixed inset-0 z-[60] flex animate-fade-in items-center justify-center bg-black/60 backdrop-blur-[3px]" role="status" aria-live="polite" onClick={clear}>
      {!reduced && <EmberCanvas originY={pot ? 0.62 : 0.5} delay={pot ? Math.round((POT_FLARE_MS / 1000) * 60) : 0} />}
      <div className="relative flex flex-col items-center px-6 text-center" onClick={(e) => e.stopPropagation()} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
        {!pot && !reduced && (
          <>
            <span className="absolute left-1/2 top-[52px] size-40 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-accent/60" style={{ animation: 'ring-out 1.4s cubic-bezier(.2,.8,.2,1) both' }} />
            <span className="absolute left-1/2 top-[52px] size-40 -translate-x-1/2 -translate-y-1/2 rounded-full border border-accent/40" style={{ animation: 'ring-out 1.8s 200ms cubic-bezier(.2,.8,.2,1) both' }} />
          </>
        )}
        {!pot && <img src="/logo.png" alt="" className="relative size-26 animate-pop drop-shadow-[0_0_40px_var(--glow)]" />}
        <div className={`${pot ? '' : 'mt-5 '}animate-rise text-sm font-medium uppercase tracking-[0.2em] text-accent`} style={at(120)}>
          {moment.title}
        </div>
        <div className="num text-gradient mt-2 animate-pop text-6xl font-semibold tracking-tight sm:text-7xl" style={{ ...at(180), filter: 'drop-shadow(0 0 30px var(--glow))' }}>
          +<CountUp key={pot ? 'pot' : 'e'} value={moment.lamports} format={(n) => formatSol(Math.round(n))} duration={1400} />
          <span className="ml-2 text-3xl sm:text-4xl">SOL</span>
        </div>
        {usd != null && (
          <div className="num mt-2 animate-rise text-lg text-muted" style={at(300)}>
            ≈ {formatFiat(usd, { unmasked: true })}
            {pot && moment.items ? <span className="text-faint"> · {moment.items} things cleaned</span> : null}
          </div>
        )}
        {moment.detail && <div className="mt-3 max-w-sm animate-rise text-sm leading-relaxed text-muted" style={at(420)}>{moment.detail}</div>}
        {pot && (
          <div className="relative mt-6">
            {!reduced && <FlyingItems count={moment.items ?? 8} />}
            <Pot />
          </div>
        )}
        <ShareActions m={moment} usd={usd} onClose={clear} />
        <div className="mt-4 text-2xs text-faint">Confirmed on-chain</div>
      </div>
    </div>
  )
}
