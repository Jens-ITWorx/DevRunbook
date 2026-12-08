import type { Lifecycle, PlaybookSource, RiskTier } from '../status/badges'

export interface PlaybookPresentation {
  readonly id: string
  readonly slug: string
  readonly title: string
  readonly outcome: string
  readonly category: string
  readonly type: string
  readonly riskTier: RiskTier
  readonly autonomyMinimum?: string
  readonly autonomyMaximum?: string
  readonly defaultAutonomy: string
  readonly tags: readonly string[]
  readonly lifecycle: Lifecycle
  readonly source: PlaybookSource
  readonly version: string
  readonly updatedAt?: string
  readonly favorite: boolean
  readonly matchReasons?: readonly string[]
}

export interface PlaybookActions {
  readonly detailHref: string
  readonly composeHref?: string
  readonly favoriteBusy?: boolean
  readonly onFavoriteChange?: (favorite: boolean) => void
}

export interface PlaybookLabels {
  readonly save: string
  readonly saved: string
  readonly addFavorite: (title: string) => string
  readonly removeFavorite: (title: string) => string
  readonly defaultAutonomy: string
  readonly supportedRange: string
  readonly rangeConnector: string
  readonly supportedTags: string
  readonly whyMatch: string
  readonly version: string
  readonly autonomy: string
  readonly updated: string
  readonly status: string
  readonly matches: string
  readonly review: string
  readonly compose: string
}
