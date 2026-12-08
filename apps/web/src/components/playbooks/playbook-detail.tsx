import type { PlaybookCatalogDetail } from '@devrunbook/db'
import { LifecycleBadge, RiskBadge, SourceBadge } from '@devrunbook/ui'
import { ArrowLeft, ArrowRight, Fingerprint } from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'

import type { PlaybookDetailViewModel } from '../../lib/playbooks'
import { DetailFavoriteButton } from './detail-favorite-button'
import type { SupportedLocale } from '../presentation/presentation-model'

function TextList({
  values,
  empty,
}: {
  readonly values: readonly string[]
  readonly empty: string
}) {
  return values.length > 0 ? (
    <ul>
      {values.map((value) => (
        <li key={value}>{value}</li>
      ))}
    </ul>
  ) : (
    <p className="drb-muted">{empty}</p>
  )
}

function DetailPanel({
  title,
  children,
  wide = false,
}: {
  readonly title: string
  readonly children: ReactNode
  readonly wide?: boolean
}) {
  return (
    <section
      className={`drb-detail-panel${wide ? ' drb-detail-panel--wide' : ''}`}
    >
      <h2>{title}</h2>
      {children}
    </section>
  )
}

export function PlaybookDetail({
  detail,
  view,
  template,
  locale = 'en',
}: {
  readonly detail: PlaybookCatalogDetail
  readonly view: PlaybookDetailViewModel
  readonly template: string
  readonly locale?: SupportedLocale
}) {
  const nl = locale === 'nl'
  const t = (en: string, dutch: string) => (nl ? dutch : en)
  const composeHref = `/composer/new?playbook=${encodeURIComponent(view.identity.slug)}&version=${encodeURIComponent(view.identity.version)}`
  const lifecycle = view.identity.lifecycle as Parameters<
    typeof LifecycleBadge
  >[0]['value']
  const riskTier = view.identity.riskTier as Parameters<
    typeof RiskBadge
  >[0]['value']

  return (
    <div className="drb-page drb-detail-page">
      <Link className="drb-back-link" href="/library">
        <ArrowLeft aria-hidden="true" size={16} />{' '}
        {t('Back to Library', 'Terug naar bibliotheek')}
      </Link>

      <article>
        <header className="drb-detail-hero">
          <div className="drb-detail-hero__badges">
            <LifecycleBadge value={lifecycle} />
            <SourceBadge value={detail.source} />
            <RiskBadge value={riskTier} />
          </div>
          <p className="drb-eyebrow">
            {view.identity.category} / {view.identity.type}
          </p>
          <h1>{view.identity.title}</h1>
          <p className="drb-detail-hero__summary">{view.identity.summary}</p>
          <div className="drb-detail-hero__actions">
            {view.recommendation.isRecommended ? (
              <Link
                className="drb-link-button drb-link-button--primary"
                href={composeHref}
              >
                {t('Compose with this version', 'Deze versie gebruiken')}{' '}
                <ArrowRight aria-hidden="true" size={16} />
              </Link>
            ) : null}
            <DetailFavoriteButton
              playbookId={detail.id}
              title={view.identity.title}
              initialFavorite={detail.favorite}
              locale={locale}
            />
          </div>
        </header>

        {view.recommendation.state !== 'recommended' ? (
          <section
            className={`drb-state drb-state--${view.recommendation.state === 'deprecated' ? 'warning' : 'info'}`}
            role="status"
          >
            <h2>
              {view.recommendation.state === 'deprecated'
                ? t('Deprecated version', 'Verouderde versie')
                : view.recommendation.state === 'draft'
                  ? t('Draft version', 'Conceptversie')
                  : t(
                      'Unavailable for composition',
                      'Niet beschikbaar voor gebruik',
                    )}
            </h2>
            <p>
              {t(
                'This version remains readable for audit and migration decisions, but it is not offered as the default composition source.',
                'Deze versie blijft leesbaar voor controle- en migratiebeslissingen, maar wordt niet als standaardbron aangeboden.',
              )}
            </p>
            {view.replacement ? (
              <p>
                {t('Replacement', 'Vervanging')}:{' '}
                <strong>{view.replacement}</strong>
              </p>
            ) : null}
          </section>
        ) : null}

        <dl className="drb-detail-facts">
          <div>
            <dt>{t('Package', 'Pakket')}</dt>
            <dd>
              {view.identity.slug}@{view.identity.version}
            </dd>
          </div>
          <div>
            <dt>{t('Autonomy', 'Zelfstandigheid')}</dt>
            <dd>
              {view.autonomy.min} {t('to', 'tot')} {view.autonomy.max};{' '}
              {t('default', 'standaard')} {view.autonomy.default}
            </dd>
          </div>
          <div>
            <dt>{t('Modes', 'Modi')}</dt>
            <dd>
              {view.modes.supported.join(', ') ||
                t('Not declared', 'Niet opgegeven')}
            </dd>
          </div>
          <div>
            <dt>{t('Published', 'Gepubliceerd')}</dt>
            <dd>
              {view.identity.publishedAt?.slice(0, 10) ??
                t('Not recorded', 'Niet vastgelegd')}
            </dd>
          </div>
          <div className="drb-detail-facts__digest">
            <dt>
              <Fingerprint aria-hidden="true" size={14} />{' '}
              {t('Content digest', 'Inhoudsdigest')}
            </dt>
            <dd>sha256:{view.identity.digest}</dd>
          </div>
        </dl>

        <div className="drb-detail-grid">
          <DetailPanel
            title={t('Intent and outcome', 'Doel en resultaat')}
            wide
          >
            <h3>{t('Problem', 'Probleem')}</h3>
            <p>
              {view.intent.problem || t('Not specified.', 'Niet opgegeven.')}
            </p>
            <h3>{t('Expected outcome', 'Verwacht resultaat')}</h3>
            <p>
              {view.intent.outcome || t('Not specified.', 'Niet opgegeven.')}
            </p>
            <div className="drb-detail-columns">
              <div>
                <h3>{t('When to use', 'Wanneer gebruiken')}</h3>
                <TextList
                  values={view.intent.whenToUse}
                  empty={t(
                    'No use cases declared.',
                    'Geen gebruikssituaties opgegeven.',
                  )}
                />
              </div>
              <div>
                <h3>{t('When not to use', 'Wanneer niet gebruiken')}</h3>
                <TextList
                  values={view.intent.whenNotToUse}
                  empty={t(
                    'No exclusions declared.',
                    'Geen uitsluitingen opgegeven.',
                  )}
                />
              </div>
            </div>
          </DetailPanel>

          <DetailPanel
            title={t('Inputs and defaults', 'Invoer en standaardwaarden')}
            wide
          >
            {view.inputs.length > 0 ? (
              <div className="drb-detail-table-wrap">
                <table className="drb-detail-table">
                  <thead>
                    <tr>
                      <th>{t('Input', 'Invoer')}</th>
                      <th>Type</th>
                      <th>{t('Requirement', 'Vereiste')}</th>
                      <th>{t('Default', 'Standaard')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.inputs.map((input) => (
                      <tr key={input.key}>
                        <th scope="row">
                          <strong>{input.label || input.key}</strong>
                          <small>{input.description}</small>
                        </th>
                        <td>{input.type}</td>
                        <td>
                          {input.required
                            ? t('Required', 'Verplicht')
                            : t('Optional', 'Optioneel')}
                          {input.sensitive
                            ? t('; sensitive', '; gevoelig')
                            : ''}
                        </td>
                        <td>{input.defaultValue ?? t('None', 'Geen')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="drb-muted">
                {t(
                  'This playbook declares no operator inputs.',
                  'Dit taakpakket vraagt geen invoer van de gebruiker.',
                )}
              </p>
            )}
          </DetailPanel>

          <DetailPanel
            title={t('Repository compatibility', 'Projectcompatibiliteit')}
          >
            <p>
              {view.compatibility.repositoryRequired
                ? t(
                    'A repository profile is required.',
                    'Een projectprofiel is verplicht.',
                  )
                : t(
                    'Repository context is optional.',
                    'Projectcontext is optioneel.',
                  )}
            </p>
            <dl className="drb-compact-facts">
              <div>
                <dt>{t('Languages', 'Talen')}</dt>
                <dd>
                  {view.compatibility.languages.join(', ') || t('Any', 'Alle')}
                </dd>
              </div>
              <div>
                <dt>Frameworks</dt>
                <dd>
                  {view.compatibility.frameworks.join(', ') || t('Any', 'Alle')}
                </dd>
              </div>
              <div>
                <dt>{t('Package managers', 'Pakketbeheerders')}</dt>
                <dd>
                  {view.compatibility.packageManagers.join(', ') ||
                    t('Any', 'Alle')}
                </dd>
              </div>
              <div>
                <dt>Databases</dt>
                <dd>
                  {view.compatibility.databases.join(', ') || t('Any', 'Alle')}
                </dd>
              </div>
              <div>
                <dt>{t('Deployments', 'Uitroltypen')}</dt>
                <dd>
                  {view.compatibility.deploymentTypes.join(', ') ||
                    t('Any', 'Alle')}
                </dd>
              </div>
            </dl>
            <h3>
              {t('Incompatible conditions', 'Niet-compatibele omstandigheden')}
            </h3>
            <TextList
              values={view.compatibility.incompatibleConditions}
              empty={t('None declared.', 'Geen opgegeven.')}
            />
          </DetailPanel>

          <DetailPanel title={t('Guardrails', 'Veiligheidsgrenzen')}>
            {view.guardrails.length > 0 ? (
              <ol className="drb-detail-steps">
                {view.guardrails.map((guardrail) => (
                  <li key={guardrail.id}>
                    <strong>{guardrail.text}</strong>
                    <span>
                      {guardrail.severity}
                      {guardrail.condition
                        ? ` · ${t('When', 'Wanneer')} ${guardrail.condition}`
                        : ''}
                    </span>
                    {guardrail.rationale ? <p>{guardrail.rationale}</p> : null}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="drb-muted">
                {t(
                  'No package-specific guardrails declared.',
                  'Geen pakketspecifieke veiligheidsgrenzen opgegeven.',
                )}
              </p>
            )}
          </DetailPanel>

          <DetailPanel title={t('Workflow', 'Werkwijze')} wide>
            <ol className="drb-detail-steps drb-detail-steps--workflow">
              {view.workflow.map((step, index) => (
                <li key={step.id || `${index}`}>
                  <span className="drb-step-number">{index + 1}</span>
                  <div>
                    <h3>{step.title || step.id}</h3>
                    <p>{step.instruction}</p>
                    <small>
                      {step.required
                        ? t('Required', 'Verplicht')
                        : t('Optional', 'Optioneel')}
                      {step.condition
                        ? ` · ${t('When', 'Wanneer')} ${step.condition}`
                        : ''}
                    </small>
                  </div>
                </li>
              ))}
            </ol>
          </DetailPanel>

          <DetailPanel
            title={t('Validation requirements', 'Controlevereisten')}
          >
            <p>
              <strong>{t('Command roles', 'Commandorollen')}:</strong>{' '}
              {view.validation.commandRoles.join(', ') ||
                t('None declared', 'Geen opgegeven')}
            </p>
            <ol className="drb-detail-steps">
              {view.validation.checks.map((check) => (
                <li key={check.id}>
                  <strong>{check.description}</strong>
                  <span>
                    {check.type} ·{' '}
                    {check.blocking
                      ? t('Blocking', 'Blokkerend')
                      : t('Non-blocking', 'Niet-blokkerend')}{' '}
                    · {t('Evidence', 'Bewijs')}:{' '}
                    {check.evidence || t('not specified', 'niet opgegeven')}
                  </span>
                  {check.condition ? (
                    <p>
                      {t('When', 'Wanneer')} {check.condition}
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          </DetailPanel>

          <DetailPanel title={t('Completion criteria', 'Afrondingscriteria')}>
            <TextList
              values={view.completion.criteria}
              empty={t(
                'No completion criteria declared.',
                'Geen afrondingscriteria opgegeven.',
              )}
            />
          </DetailPanel>

          <DetailPanel
            title={t('Quality and limitations', 'Kwaliteit en beperkingen')}
          >
            <p>
              <strong>{t('Review status', 'Beoordelingsstatus')}:</strong>{' '}
              {view.quality.reviewStatus || t('Unreviewed', 'Niet beoordeeld')}
            </p>
            <h3>{t('Tested stacks', 'Geteste stacks')}</h3>
            <TextList
              values={view.quality.testedStacks}
              empty={t(
                'No tested stacks recorded.',
                'Geen geteste stacks vastgelegd.',
              )}
            />
            <h3>{t('Known limitations', 'Bekende beperkingen')}</h3>
            <TextList
              values={view.quality.knownLimitations}
              empty={t(
                'No known limitations recorded.',
                'Geen bekende beperkingen vastgelegd.',
              )}
            />
          </DetailPanel>

          <DetailPanel title={t('Package files', 'Pakketbestanden')}>
            {view.packageFiles.length > 0 ? (
              <ul className="drb-file-list">
                {view.packageFiles.map((file) => (
                  <li key={file.path}>
                    <code>{file.path}</code>
                    <span>
                      {file.role} ·{' '}
                      {file.includedInDigest
                        ? t('digest-bound', 'aan digest gebonden')
                        : t(
                            'not digest-bound',
                            'niet aan digest gebonden',
                          )}{' '}
                      ·{' '}
                      {file.exportByDefault
                        ? t('exported', 'geëxporteerd')
                        : t('not exported', 'niet geëxporteerd')}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="drb-muted">
                {t(
                  'No package-file inventory declared.',
                  'Geen inventaris van pakketbestanden opgegeven.',
                )}
              </p>
            )}
          </DetailPanel>

          <DetailPanel
            title={t(
              'Deterministic template preview',
              'Vast sjabloonvoorbeeld',
            )}
            wide
          >
            <p className="drb-muted">
              {t(
                'This is governed package text only. Viewing it does not execute commands or connect to a repository.',
                'Dit is uitsluitend gecontroleerde pakkettekst. Bekijken voert geen commando’s uit en maakt geen verbinding met een project.',
              )}
            </p>
            <pre className="drb-template-preview">
              <code>{template}</code>
            </pre>
          </DetailPanel>

          <DetailPanel title={t('Version history', 'Versiehistoriek')} wide>
            <ol className="drb-version-list">
              {detail.versions.map((version) => (
                <li key={version.version}>
                  <Link
                    href={`/library/${detail.slug}/versions/${encodeURIComponent(version.version)}`}
                    aria-current={
                      version.version === view.identity.version
                        ? 'page'
                        : undefined
                    }
                  >
                    {version.version}
                  </Link>
                  <span>{version.lifecycle}</span>
                  <time dateTime={version.publishedAt.toISOString()}>
                    {version.publishedAt.toISOString().slice(0, 10)}
                  </time>
                  <code>{version.digest.slice(0, 12)}…</code>
                </li>
              ))}
            </ol>
          </DetailPanel>
        </div>
      </article>
    </div>
  )
}
