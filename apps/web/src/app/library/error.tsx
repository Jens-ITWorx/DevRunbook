'use client'

import { StatePanel } from '@devrunbook/ui'

export default function LibraryError({
  reset,
}: {
  readonly reset: () => void
}) {
  return (
    <div className="drb-page">
      <StatePanel
        tone="danger"
        title="The library is temporarily unavailable"
        description="The stable application shell remains available. Retry the catalog request when the database connection has recovered."
        actions={
          <button type="button" className="drb-button" onClick={reset}>
            Retry
          </button>
        }
      />
    </div>
  )
}
