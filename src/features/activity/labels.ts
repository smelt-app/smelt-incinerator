import type { ActivityType } from '../../lib/types'

export const ACTIVITY_LABEL: Record<ActivityType, string> = {
  cleanup: 'Cleanup',
  'token-burn': 'Token burn',
  'nft-burn': 'NFT burn',
  'account-close': 'Account closure',
  'rent-recovered': 'Rent recovered',
  'dust-conversion': 'Dust conversion',
  privacy: 'Privacy',
  'wallet-connected': 'Wallet',
  'wallet-removed': 'Wallet',
  failed: 'Failed',
}
