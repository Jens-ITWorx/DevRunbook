'use client'

import { RefreshCw } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

export function RepositoryRefreshButton({
  repositoryId,
}: {
  readonly repositoryId?: string
}) {
  const router = useRouter()
  const [state, setState] = useState<'idle' | 'pending' | 'done' | 'failed'>(
    'idle',
  )
  const endpoint = repositoryId
    ? `/api/v1/repositories/${encodeURIComponent(repositoryId)}/refresh`
    : '/api/v1/repositories/refresh'
  return (
    <div aria-live="polite">
      <button
        disabled={state === 'pending'}
        onClick={async () => {
          setState('pending')
          const result = await fetch(endpoint, {
            method: 'POST',
            headers: { 'idempotency-key': crypto.randomUUID() },
          }).catch(() => null)
          if (!result?.ok) {
            setState('failed')
            return
          }
          setState('done')
          router.refresh()
        }}
        type="button"
      >
        <RefreshCw aria-hidden="true" size={16} />
        {state === 'pending'
          ? 'Refresh queued…'
          : repositoryId
            ? 'Refresh project'
            : 'Refresh all'}
      </button>
      {state === 'done' ? <span>Refresh queued safely.</span> : null}
      {state === 'failed' ? (
        <span role="alert">Refresh could not be queued. Try again later.</span>
      ) : null}
    </div>
  )
}
