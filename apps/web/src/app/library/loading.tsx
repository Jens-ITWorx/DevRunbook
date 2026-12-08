import { Skeleton } from '@devrunbook/ui'

export default function LibraryLoading() {
  return (
    <div className="drb-page" aria-busy="true">
      <p className="drb-eyebrow">Playbook registry</p>
      <h1>Library</h1>
      <div className="drb-library-grid" aria-label="Loading playbooks">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="drb-playbook-skeleton" />
        ))}
      </div>
    </div>
  )
}
