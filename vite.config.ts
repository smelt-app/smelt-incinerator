/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { createApiHandler, resolveConfig } from './server/proxy.mjs'

/**
 * Mounts the server-side API (server/proxy.mjs) into Vite's dev and preview
 * servers, so `npm run dev` works on its own. Keys from .env stay in Node.
 */
function serverApi(env: Record<string, string>): Plugin {
  const handler = createApiHandler(resolveConfig(env))
  return {
    name: 'incinerator-api',
    configureServer: (server) => void server.middlewares.use((req, res, next) => void handler(req, res, next)),
    configurePreviewServer: (server) => void server.middlewares.use((req, res, next) => void handler(req, res, next)),
  }
}

/**
 * `--mode fork` (npm run dev:fork) points the proxy at the local Surfpool
 * mainnet fork from `npm run fork`, and turns Privacy Rings off there.
 */
function apiEnv(mode: string): Record<string, string> {
  const base = { ...loadEnv(mode, process.cwd(), ''), ...(process.env as Record<string, string>) }
  if (mode !== 'fork') return base
  return { ...base, VITE_SOLANA_CLUSTER: 'mainnet-beta', RPC_URL: process.env.FORK_RPC_URL || 'http://127.0.0.1:8899', SPR_URL: 'off' }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), serverApi(apiEnv(mode))],
  define: {
    // web3.js 1.x and spl-token reference `global`
    global: 'globalThis',
  },
  build: {
    chunkSizeWarningLimit: 1600,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
  },
}))
