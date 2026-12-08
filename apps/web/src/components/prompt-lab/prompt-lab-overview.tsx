import type { PrivatePlaybookDraftSummary } from '@devrunbook/application'
import Link from 'next/link'

import { privatePlaybookHref, sortPrivateDrafts } from './prompt-lab-model'
import { PromptLabImport } from './prompt-lab-import'
import styles from './prompt-lab.module.css'
import type { SupportedLocale } from '../presentation/presentation-model'

export type PromptLabOverviewModel =
  | {
      readonly status: 'ready'
      readonly drafts: readonly PrivatePlaybookDraftSummary[]
      readonly canWrite: boolean
    }
  | { readonly status: 'degraded'; readonly canWrite: boolean }

export function PromptLabOverview({
  model,
  locale = 'en',
}: {
  readonly model: PromptLabOverviewModel
  readonly locale?: SupportedLocale
}) {
  const nl = locale === 'nl'
  const t = (en: string, dutch: string) => (nl ? dutch : en)
  const drafts = model.status === 'ready' ? sortPrivateDrafts(model.drafts) : []
  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <div>
          <p className={styles.eyebrow}>
            {t('Governed authoring', 'Gecontroleerd schrijven')}
          </p>
          <h1>Prompt Lab</h1>
          <p>
            {t(
              'Inspect complete package files, refine private drafts and attach real evidence before making a quality claim.',
              'Controleer volledige pakketbestanden, verfijn eigen concepten en voeg echt bewijs toe voordat je een kwaliteitsclaim maakt.',
            )}
          </p>
        </div>
        <div
          className={styles.heroMetric}
          aria-label={`${drafts.length} ${t('packages', 'pakketten')}`}
        >
          <strong>{drafts.length}</strong>
          <span>{t('private packages', 'eigen pakketten')}</span>
        </div>
      </header>

      <PromptLabImport canWrite={model.canWrite} locale={locale} />

      {model.status === 'degraded' ? (
        <section className={styles.statePanel} role="alert">
          <p className={styles.eyebrow}>
            {t('Storage unavailable', 'Opslag niet beschikbaar')}
          </p>
          <h2>
            {t(
              'Private packages cannot be loaded right now.',
              'Eigen pakketten kunnen nu niet worden geladen.',
            )}
          </h2>
          <p>
            {t(
              'No fallback content is shown. Retry when the database is healthy; existing packages remain unchanged.',
              'Er wordt geen vervangende inhoud getoond. Probeer opnieuw wanneer de database gezond is; bestaande pakketten blijven ongewijzigd.',
            )}
          </p>
          <Link className={styles.secondaryAction} href="/prompt-lab">
            {t('Retry', 'Opnieuw proberen')}
          </Link>
        </section>
      ) : drafts.length === 0 ? (
        <section className={styles.statePanel}>
          <p className={styles.eyebrow}>
            {t('Empty workspace', 'Lege werkruimte')}
          </p>
          <h2>
            {t(
              'Your private package bench is ready.',
              'Je eigen pakketwerkbank is gereed.',
            )}
          </h2>
          <p>
            {t(
              'Import a schema-valid ZIP above. DevRunbook creates a draft without implying review, validation or production evidence.',
              'Importeer hierboven een ZIP die aan het schema voldoet. DevRunbook maakt een concept zonder beoordeling, validatie of productiebewijs te veronderstellen.',
            )}
          </p>
        </section>
      ) : (
        <section aria-labelledby="private-packages-title">
          <div className={styles.sectionHeading}>
            <div>
              <p className={styles.eyebrow}>
                {t('Workspace library', 'Werkruimtebibliotheek')}
              </p>
              <h2 id="private-packages-title">
                {t('Private packages', 'Eigen pakketten')}
              </h2>
            </div>
            <p>
              {t(
                'Ordered by most recent draft change.',
                'Gesorteerd op de recentste conceptwijziging.',
              )}
            </p>
          </div>
          <div className={styles.cards}>
            {drafts.map((draft) => (
              <article className={styles.card} key={draft.versionId}>
                <div className={styles.badges}>
                  <span
                    data-tone={
                      draft.lifecycle === 'draft' ? 'warning' : 'positive'
                    }
                  >
                    {draft.lifecycle}
                  </span>
                  <span>v{draft.semanticVersion}</span>
                </div>
                <p className={styles.kicker}>{draft.slug}</p>
                <h3>
                  <Link href={privatePlaybookHref(draft.versionId)}>
                    {draft.title}
                  </Link>
                </h3>
                <dl className={styles.facts}>
                  <div>
                    <dt>{t('Draft revision', 'Conceptrevisie')}</dt>
                    <dd>{draft.draftRevision}</dd>
                  </div>
                  <div>
                    <dt>{t('Updated', 'Bijgewerkt')}</dt>
                    <dd>{draft.updatedAt.slice(0, 16).replace('T', ' ')}</dd>
                  </div>
                </dl>
                <code className={styles.digest} title={draft.draftDigest}>
                  {draft.draftDigest.slice(0, 12)}…
                </code>
                <Link
                  className={styles.cardAction}
                  href={privatePlaybookHref(draft.versionId)}
                >
                  {t('Open workbench', 'Werkbank openen')}{' '}
                  <span aria-hidden="true">→</span>
                </Link>
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
