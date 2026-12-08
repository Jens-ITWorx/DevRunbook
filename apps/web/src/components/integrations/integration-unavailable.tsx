import styles from './integration-presentation.module.css'

export function IntegrationUnavailable({
  title,
  message,
}: {
  readonly title: string
  readonly message: string
}) {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>Workspace settings</p>
          <h1>{title}</h1>
        </div>
        <a className={styles.secondaryAction} href="/settings/integrations">
          Integrations
        </a>
      </header>
      <section className={styles.statePanel} data-tone="warning" role="status">
        <p className={styles.eyebrow}>Integration service unavailable</p>
        <h2>Remote connection data cannot be loaded right now.</h2>
        <p>{message}</p>
        <p>Manual repository profiles and retained snapshots remain usable.</p>
      </section>
    </div>
  )
}
