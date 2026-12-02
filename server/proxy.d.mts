import type { IncomingMessage, ServerResponse } from 'node:http'

export interface ProxyConfig {
  cluster: 'mainnet-beta' | 'devnet'
  rpcUrl: string
  rpcIsPublic: boolean
  jupiterKey: string
  heliusKey: string
  /** Privacy Rings /v1/spr base, or '' when not configured. */
  sprUrl: string
  jupiterUrl: string
  allowedOrigins: string[]
}

export function loadDotEnv(path: string): void
export function resolveConfig(env?: Record<string, string | undefined>): ProxyConfig
export function createApiHandler(config: ProxyConfig): (req: IncomingMessage, res: ServerResponse, next?: () => void) => Promise<void> | void
