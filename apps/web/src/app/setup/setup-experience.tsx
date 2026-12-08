'use client'

import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Check,
  CheckCircle2,
  CircleDashed,
  Database,
  ExternalLink,
  KeyRound,
  PackageCheck,
  RotateCw,
  ServerCog,
  ShieldCheck,
} from 'lucide-react'
import Link from 'next/link'
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { PublicLocaleControl } from '../../components/presentation/public-locale-control'
import type { SupportedLocale } from '../../components/presentation/presentation-model'
import {
  createSetupRequest,
  type InstanceStatus,
  postSetupRequest,
  readInstanceStatus,
} from './setup-form'

function Field({
  children,
  description,
  htmlFor,
  label,
}: {
  children: ReactNode
  description: string
  htmlFor: string
  label: string
}) {
  const descriptionId = `${htmlFor}-description`
  return (
    <div>
      <label htmlFor={htmlFor} className="text-sm font-medium text-white/88">
        {label}
      </label>
      <p id={descriptionId} className="mt-1 text-xs leading-5 text-white/45">
        {description}
      </p>
      <div className="mt-2">{children}</div>
    </div>
  )
}

const inputClassName =
  'w-full rounded-xl border border-white/12 bg-black/30 px-3.5 py-3 text-sm text-white placeholder:text-white/25 focus:border-lime-300/50 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50'

function SectionCard({
  children,
  description,
  icon,
  id,
  step,
  title,
}: {
  children: ReactNode
  description: string
  icon: ReactNode
  id: string
  step: string
  title: string
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-heading`}
      className="scroll-mt-6 rounded-3xl border border-white/10 bg-white/[0.035] p-5 sm:p-7"
    >
      <div className="flex items-start gap-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-lime-300/20 bg-lime-300/10 text-lime-300">
          {icon}
        </span>
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-white/38">
            {step}
          </p>
          <h2
            id={`${id}-heading`}
            className="mt-1 text-xl font-medium tracking-tight"
          >
            {title}
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-white/48">
            {description}
          </p>
        </div>
      </div>
      <div className="mt-6">{children}</div>
    </section>
  )
}

function StatusBadge({
  status,
  locale,
}: {
  status: InstanceStatus
  locale: SupportedLocale
}) {
  const healthy = status.state === 'uninitialized' || status.state === 'ready'
  const labels =
    locale === 'nl'
      ? {
          uninitialized: 'nog niet ingesteld',
          initializing: 'wordt ingesteld',
          ready: 'klaar',
          recovery_required: 'herstel vereist',
          migration_required: 'migratie vereist',
          maintenance: 'onderhoud',
        }
      : null
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs ${
        healthy
          ? 'border-lime-300/25 bg-lime-300/10 text-lime-200'
          : 'border-amber-300/25 bg-amber-300/10 text-amber-100'
      }`}
    >
      {healthy ? (
        <CheckCircle2 aria-hidden="true" size={14} />
      ) : (
        <AlertTriangle aria-hidden="true" size={14} />
      )}
      {labels?.[status.state] ?? status.state.replaceAll('_', ' ')}
    </span>
  )
}

export function SetupExperience({
  locale,
}: {
  readonly locale: SupportedLocale
}) {
  const nl = locale === 'nl'
  const t = (english: string, dutch: string) => (nl ? dutch : english)
  const sections = [
    ['system-state', t('System state', 'Systeemstatus')],
    ['instance-identity', t('Instance identity', 'Serveridentiteit')],
    ['owner-account', t('Owner account', 'Eigenaarsaccount')],
    [
      'storage-retention',
      t('Storage & retention', 'Opslag en bewaartermijnen'),
    ],
    ['catalog-verification', t('Catalog verification', 'Cataloguscontrole')],
    ['completion', t('Completion', 'Afronding')],
  ] as const
  const [status, setStatus] = useState<InstanceStatus | null>(null)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [completed, setCompleted] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const errorRef = useRef<HTMLDivElement>(null)

  const refreshStatus = useCallback(
    async (signal?: AbortSignal) => {
      setStatusError(null)
      try {
        setStatus(await readInstanceStatus(signal))
      } catch (error) {
        if (signal?.aborted) return
        setStatusError(
          nl
            ? 'De systeemstatus kon niet worden geladen.'
            : error instanceof Error
              ? error.message
              : 'System state could not be loaded.',
        )
      }
    },
    [nl],
  )

  useEffect(() => {
    const controller = new AbortController()
    void refreshStatus(controller.signal)
    const publicUrl = formRef.current?.elements.namedItem('publicBaseUrl')
    if (publicUrl instanceof HTMLInputElement && !publicUrl.value) {
      publicUrl.value = window.location.origin
    }
    return () => controller.abort()
  }, [refreshStatus])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitError(null)
    setSubmitting(true)
    const form = event.currentTarget
    try {
      const request = createSetupRequest(new FormData(form))
      const nextStatus = await postSetupRequest(request)
      setStatus(nextStatus)
      setCompleted(true)
    } catch (error) {
      setSubmitError(
        nl
          ? 'De instelling kon niet worden afgerond. Controleer de velden en probeer opnieuw.'
          : error instanceof Error
            ? error.message
            : 'Setup could not be completed.',
      )
      requestAnimationFrame(() => errorRef.current?.focus())
    } finally {
      for (const name of [
        'password',
        'passwordConfirmation',
        'bootstrapToken',
      ]) {
        const input = form.elements.namedItem(name)
        if (input instanceof HTMLInputElement) input.value = ''
      }
      setSubmitting(false)
    }
  }

  const unavailable =
    status?.state === 'recovery_required' ||
    status?.state === 'migration_required' ||
    status?.state === 'maintenance'
  const inProgress = status?.state === 'initializing'
  const ready = completed || status?.state === 'ready'

  return (
    <main className="mx-auto min-h-screen max-w-[1440px] px-4 py-5 sm:px-7 lg:px-10">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-5">
        <Link href="/" className="flex items-center gap-3 no-underline">
          <span className="grid size-9 place-items-center rounded-xl bg-lime-300 text-black">
            <ShieldCheck aria-hidden="true" size={20} />
          </span>
          <span>
            <span className="block text-sm font-semibold">DevRunbook</span>
            <span className="block text-[10px] uppercase tracking-[0.18em] text-white/40">
              {t('First-run control plane', 'Eerste configuratie')}
            </span>
          </span>
        </Link>
        <div className="flex items-center gap-3">
          <span className="hidden text-xs text-white/55 sm:inline">
            {t(
              'Local owner setup · no Gitea required',
              'Lokale eigenaar · Gitea niet vereist',
            )}
          </span>
          <PublicLocaleControl locale={locale} />
        </div>
      </header>

      <div className="grid gap-8 py-8 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-12 lg:py-12">
        <aside className="lg:sticky lg:top-8 lg:self-start">
          <p className="text-xs uppercase tracking-[0.2em] text-lime-300/80">
            {t('Secure bootstrap', 'Veilige ingebruikname')}
          </p>
          <h1 className="mt-3 text-3xl font-medium leading-tight tracking-[-0.035em] sm:text-4xl">
            {t('Make this instance yours.', 'Maak deze server van jou.')}
          </h1>
          <p className="mt-4 text-sm leading-6 text-white/48">
            {t(
              'Identity, ownership, configuration, and the 28 built-ins are committed atomically. A failed setup does not create a partial owner.',
              'Identiteit, eigenaarschap, instellingen en de 28 ingebouwde taken worden samen opgeslagen. Een mislukte poging maakt geen onvolledig account aan.',
            )}
          </p>
          <nav
            aria-label={t('Setup sections', 'Onderdelen van de instelling')}
            className="mt-7 hidden lg:block"
          >
            <ol className="space-y-1 border-l border-white/10 pl-4">
              {sections.map(([id, label], index) => (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    className="flex items-center gap-3 rounded-lg px-2 py-2 text-xs text-white/48 no-underline hover:bg-white/5 hover:text-white"
                  >
                    <span className="font-mono text-white/25">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    {label}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        </aside>

        <div className="min-w-0">
          {ready ? (
            <section className="rounded-3xl border border-lime-300/20 bg-lime-300/[0.07] p-6 sm:p-9">
              <span className="grid size-12 place-items-center rounded-2xl bg-lime-300 text-black">
                <Check aria-hidden="true" size={24} strokeWidth={2.5} />
              </span>
              <p className="mt-7 text-xs uppercase tracking-[0.2em] text-lime-200">
                {t('Instance ready', 'Server klaar')}
              </p>
              <h2 className="mt-2 text-3xl font-medium tracking-tight">
                {t('Setup completed safely.', 'Instelling veilig afgerond.')}
              </h2>
              <p className="mt-4 max-w-2xl text-sm leading-6 text-white/58">
                {t(
                  'The owner, personal workspace, configuration, and built-in catalog are persisted. Create and test an operator backup before relying on this instance for irreplaceable history.',
                  'De eigenaar, persoonlijke werkruimte, instellingen en ingebouwde catalogus zijn opgeslagen. Maak en test een serverback-up voordat je onvervangbare geschiedenis aan deze installatie toevertrouwt.',
                )}
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Link
                  href="/login"
                  className="inline-flex items-center gap-2 rounded-xl bg-lime-300 px-5 py-3 text-sm font-semibold !text-black no-underline"
                >
                  {t('Sign in to DevRunbook', 'Aanmelden bij DevRunbook')}{' '}
                  <ArrowRight aria-hidden="true" size={16} />
                </Link>
                <Link
                  href="/library"
                  className="inline-flex items-center gap-2 rounded-xl border border-white/12 px-5 py-3 text-sm text-white/68 no-underline"
                >
                  {t('Inspect catalog', 'Catalogus bekijken')}{' '}
                  <ExternalLink aria-hidden="true" size={15} />
                </Link>
              </div>
            </section>
          ) : (
            <form ref={formRef} onSubmit={submit} className="space-y-4">
              <SectionCard
                id="system-state"
                step={t('01 · Preflight', '01 · Voorcontrole')}
                title={t('System state', 'Systeemstatus')}
                description={t(
                  'Setup remains disabled until the application can read a safe database state.',
                  'Instellen blijft geblokkeerd tot DevRunbook een veilige databasestatus kan lezen.',
                )}
                icon={<Database aria-hidden="true" size={19} />}
              >
                {!status && !statusError ? (
                  <div
                    role="status"
                    className="flex items-center gap-3 rounded-2xl border border-white/9 bg-black/20 p-4 text-sm text-white/55"
                  >
                    <CircleDashed
                      aria-hidden="true"
                      size={18}
                      className="animate-spin motion-reduce:animate-none"
                    />
                    {t(
                      'Reading database and schema state…',
                      'Database- en schemastatus lezen…',
                    )}
                  </div>
                ) : statusError ? (
                  <div className="rounded-2xl border border-amber-300/20 bg-amber-300/[0.07] p-4">
                    <div className="flex items-start gap-3">
                      <AlertTriangle
                        aria-hidden="true"
                        size={18}
                        className="mt-0.5 shrink-0 text-amber-200"
                      />
                      <div>
                        <p className="text-sm font-medium text-amber-100">
                          {t(
                            'System state unavailable',
                            'Systeemstatus niet beschikbaar',
                          )}
                        </p>
                        <p className="mt-1 text-xs leading-5 text-white/50">
                          {statusError}{' '}
                          {t(
                            'Setup has not been attempted.',
                            'Er is nog geen instelling geprobeerd.',
                          )}
                        </p>
                        <button
                          type="button"
                          onClick={() => void refreshStatus()}
                          className="mt-3 inline-flex items-center gap-2 rounded-lg border border-white/12 px-3 py-2 text-xs text-white/75"
                        >
                          <RotateCw aria-hidden="true" size={13} />{' '}
                          {t('Retry', 'Opnieuw proberen')}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : status ? (
                  <div aria-live="polite" className="grid gap-3 sm:grid-cols-3">
                    <div className="rounded-2xl border border-white/9 bg-black/20 p-4 sm:col-span-2">
                      <p className="text-xs text-white/40">
                        {t('Instance state', 'Serverstatus')}
                      </p>
                      <div className="mt-2">
                        <StatusBadge status={status} locale={locale} />
                      </div>
                      {status.warnings.length > 0 && (
                        <ul className="mt-3 space-y-1 text-xs text-amber-100/75">
                          {status.warnings.map((warning) => (
                            <li key={warning}>• {warning}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div className="rounded-2xl border border-white/9 bg-black/20 p-4">
                      <p className="text-xs text-white/40">Schema</p>
                      <p className="mt-2 font-mono text-sm text-white/78">
                        {status.schemaVersion}
                      </p>
                    </div>
                  </div>
                ) : null}
                {(unavailable || inProgress) && (
                  <div
                    role="alert"
                    className="mt-4 rounded-2xl border border-amber-300/20 bg-amber-300/[0.07] p-4 text-sm leading-6 text-amber-50/80"
                  >
                    {inProgress
                      ? t(
                          'Another setup transaction is in progress. Wait briefly and refresh; do not open a second owner transaction.',
                          'Een andere instelling is bezig. Wacht even en vernieuw; start geen tweede eigenaarsregistratie.',
                        )
                      : t(
                          'The database is degraded, in maintenance, or requires migration. Repair the operator-visible state before entering credentials.',
                          'De database vereist herstel, onderhoud of migratie. Los de zichtbare serverstatus op voordat je accountgegevens invult.',
                        )}
                    <button
                      type="button"
                      onClick={() => void refreshStatus()}
                      className="ml-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-200/20 px-3 py-1.5 text-xs"
                    >
                      <RotateCw aria-hidden="true" size={12} />{' '}
                      {t('Refresh', 'Vernieuwen')}
                    </button>
                  </div>
                )}
              </SectionCard>

              <fieldset
                disabled={
                  !status || status.state !== 'uninitialized' || submitting
                }
                className="contents"
              >
                <SectionCard
                  id="instance-identity"
                  step={t('02 · Identity', '02 · Identiteit')}
                  title={t('Instance identity', 'Serveridentiteit')}
                  description={t(
                    'Choose the name operators will recognize and the canonical URL used in generated links.',
                    'Kies een herkenbare servernaam en het vaste adres voor gegenereerde links.',
                  )}
                  icon={<ServerCog aria-hidden="true" size={19} />}
                >
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field
                      htmlFor="instanceName"
                      label={t('Instance name', 'Servernaam')}
                      description={t(
                        'Visible to users; 100 characters maximum.',
                        'Zichtbaar voor gebruikers; maximaal 100 tekens.',
                      )}
                    >
                      <input
                        id="instanceName"
                        name="instanceName"
                        required
                        maxLength={100}
                        defaultValue="DevRunbook"
                        autoComplete="organization"
                        aria-describedby="instanceName-description"
                        className={inputClassName}
                      />
                    </Field>
                    <Field
                      htmlFor="publicBaseUrl"
                      label={t('Public base URL', 'Publiek basisadres')}
                      description={t(
                        'Use the final reverse-proxy URL when one is configured.',
                        'Gebruik het uiteindelijke reverse-proxyadres als dat is ingesteld.',
                      )}
                    >
                      <input
                        id="publicBaseUrl"
                        name="publicBaseUrl"
                        type="url"
                        inputMode="url"
                        required
                        placeholder="https://runbooks.example.com"
                        aria-describedby="publicBaseUrl-description"
                        className={inputClassName}
                      />
                    </Field>
                  </div>
                  <div className="mt-5 rounded-2xl border border-sky-300/15 bg-sky-300/[0.05] p-4">
                    <p className="text-sm font-medium text-sky-100">
                      {t('Gitea is optional', 'Gitea is optioneel')}
                    </p>
                    <p className="mt-1 text-xs leading-5 text-white/48">
                      {t(
                        'Skipped for first run. DevRunbook remains fully usable with manual repository profiles; connect read-only Gitea later from settings.',
                        'De eerste ingebruikname slaat Gitea over. DevRunbook werkt volledig met handmatige projectprofielen; verbind Gitea later alleen-lezen via de instellingen.',
                      )}
                    </p>
                  </div>
                </SectionCard>

                <SectionCard
                  id="owner-account"
                  step={t('03 · Ownership', '03 · Eigenaarschap')}
                  title={t('Create the local owner', 'Maak de lokale eigenaar')}
                  description={t(
                    'This account becomes the only initial instance owner and receives a personal workspace.',
                    'Dit account wordt de eerste en enige servereigenaar en krijgt een persoonlijke werkruimte.',
                  )}
                  icon={<KeyRound aria-hidden="true" size={19} />}
                >
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field
                      htmlFor="displayName"
                      label={t('Display name', 'Weergavenaam')}
                      description={t(
                        'Shown in authored content and audit attribution.',
                        'Zichtbaar bij aangemaakte inhoud en in het controlelogboek.',
                      )}
                    >
                      <input
                        id="displayName"
                        name="displayName"
                        required
                        maxLength={100}
                        autoComplete="name"
                        aria-describedby="displayName-description"
                        className={inputClassName}
                      />
                    </Field>
                    <Field
                      htmlFor="email"
                      label={t('Owner email', 'E-mailadres van eigenaar')}
                      description={t(
                        'Used for local sign-in; normalized before persistence.',
                        'Gebruikt voor lokaal aanmelden en genormaliseerd voor opslag.',
                      )}
                    >
                      <input
                        id="email"
                        name="email"
                        type="email"
                        required
                        autoComplete="email"
                        inputMode="email"
                        aria-describedby="email-description"
                        className={inputClassName}
                      />
                    </Field>
                    <Field
                      htmlFor="password"
                      label={t('Password', 'Wachtwoord')}
                      description={t(
                        '12–128 characters. It is sent once over this connection and never echoed.',
                        '12–128 tekens. Het wordt één keer over deze verbinding verstuurd en nooit weergegeven.',
                      )}
                    >
                      <input
                        id="password"
                        name="password"
                        type="password"
                        required
                        minLength={12}
                        maxLength={128}
                        autoComplete="new-password"
                        aria-describedby="password-description"
                        className={inputClassName}
                      />
                    </Field>
                    <Field
                      htmlFor="passwordConfirmation"
                      label={t('Confirm password', 'Wachtwoord bevestigen')}
                      description={t(
                        'Re-enter the password to prevent an unrecoverable typo.',
                        'Vul het opnieuw in om een onherstelbare typefout te voorkomen.',
                      )}
                    >
                      <input
                        id="passwordConfirmation"
                        name="passwordConfirmation"
                        type="password"
                        required
                        minLength={12}
                        maxLength={128}
                        autoComplete="new-password"
                        aria-describedby="passwordConfirmation-description"
                        className={inputClassName}
                      />
                    </Field>
                  </div>
                  <div className="mt-5 border-t border-white/8 pt-5">
                    <Field
                      htmlFor="bootstrapToken"
                      label={t('Bootstrap token', 'Ingebruiknametoken')}
                      description={t(
                        'Enter the operator-configured token. Leave blank only for an explicitly permitted direct loopback setup.',
                        'Vul het token van de serverbeheerder in. Laat dit alleen leeg wanneer directe lokale ingebruikname uitdrukkelijk is toegestaan.',
                      )}
                    >
                      <input
                        id="bootstrapToken"
                        name="bootstrapToken"
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        aria-describedby="bootstrapToken-description"
                        className={inputClassName}
                      />
                    </Field>
                  </div>
                </SectionCard>

                <SectionCard
                  id="storage-retention"
                  step={t('04 · Data lifecycle', '04 · Gegevensbeheer')}
                  title={t('Storage & retention', 'Opslag en bewaartermijnen')}
                  description={t(
                    'The artifact location is operator-managed. Choose bounded retention for generated files, evidence, and operational records.',
                    'De beheerder bepaalt de opslaglocatie. Kies begrensde bewaartermijnen voor bestanden, bewijs en systeemgegevens.',
                  )}
                  icon={<Archive aria-hidden="true" size={19} />}
                >
                  <div className="mb-5 rounded-2xl border border-white/9 bg-black/20 p-4 text-xs leading-5 text-white/50">
                    {t(
                      "Artifact storage uses the server's configured private artifact root. This setup page never accepts filesystem paths or storage credentials.",
                      'Bestanden gebruiken de afgeschermde opslaglocatie van de server. Dit scherm vraagt nooit om bestandspaden of opslagwachtwoorden.',
                    )}
                  </div>
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field
                      htmlFor="artifactDays"
                      label={t(
                        'Binary artifacts (days)',
                        'Downloadbare bestanden (dagen)',
                      )}
                      description={t(
                        'Generated prompt text remains immutable; downloadable files expire separately.',
                        'Gegenereerde taaktekst blijft onveranderlijk; downloadbare bestanden verlopen afzonderlijk.',
                      )}
                    >
                      <input
                        id="artifactDays"
                        name="artifactDays"
                        type="number"
                        min={1}
                        max={3650}
                        step={1}
                        required
                        defaultValue={90}
                        aria-describedby="artifactDays-description"
                        className={inputClassName}
                      />
                    </Field>
                    <Field
                      htmlFor="snapshotCountPerRepository"
                      label={t(
                        'Snapshots per repository',
                        'Momentopnamen per project',
                      )}
                      description={t(
                        'Referenced snapshots are retained regardless of this rolling count.',
                        'Momentopnamen waarnaar wordt verwezen blijven bewaard, ongeacht dit maximum.',
                      )}
                    >
                      <input
                        id="snapshotCountPerRepository"
                        name="snapshotCountPerRepository"
                        type="number"
                        min={1}
                        max={1000}
                        step={1}
                        required
                        defaultValue={20}
                        aria-describedby="snapshotCountPerRepository-description"
                        className={inputClassName}
                      />
                    </Field>
                    <Field
                      htmlFor="auditEventDays"
                      label={t(
                        'Audit events (days)',
                        'Controlelogboek (dagen)',
                      )}
                      description={t(
                        'Append-only security and ownership events. Minimum 30 days.',
                        'Alleen-aanvulbare beveiligings- en eigenaarsgebeurtenissen. Minimaal 30 dagen.',
                      )}
                    >
                      <input
                        id="auditEventDays"
                        name="auditEventDays"
                        type="number"
                        min={30}
                        max={3650}
                        step={1}
                        required
                        defaultValue={180}
                        aria-describedby="auditEventDays-description"
                        className={inputClassName}
                      />
                    </Field>
                    <Field
                      htmlFor="operationalLogDays"
                      label={t(
                        'Operational logs (days)',
                        'Systeemlogboeken (dagen)',
                      )}
                      description={t(
                        'Secret-redacted server logs; default 30 days.',
                        'Serverlogboeken waar geheimen uit verwijderd zijn; standaard 30 dagen.',
                      )}
                    >
                      <input
                        id="operationalLogDays"
                        name="operationalLogDays"
                        type="number"
                        min={1}
                        max={365}
                        step={1}
                        required
                        defaultValue={30}
                        aria-describedby="operationalLogDays-description"
                        className={inputClassName}
                      />
                    </Field>
                  </div>
                </SectionCard>

                <SectionCard
                  id="catalog-verification"
                  step={t('05 · Content proof', '05 · Inhoudscontrole')}
                  title={t(
                    'Verify the built-in catalog',
                    'Controleer de ingebouwde catalogus',
                  )}
                  description={t(
                    'Setup imports the canonical packages only after schema, semantic, inventory, and digest validation succeeds.',
                    'De ingebouwde pakketten worden pas geïmporteerd nadat structuur, betekenis, inventaris en vingerafdruk correct zijn bevonden.',
                  )}
                  icon={<PackageCheck aria-hidden="true" size={19} />}
                >
                  <div className="grid gap-3 sm:grid-cols-3">
                    {[
                      ['28', t('P0 packages', 'P0-pakketten')],
                      ['v1.2', t('contract pack', 'contractpakket')],
                      [
                        'SHA-256',
                        t('content digests', 'inhoudsvingerafdrukken'),
                      ],
                    ].map(([value, label]) => (
                      <div
                        key={label}
                        className="rounded-2xl border border-white/9 bg-black/20 p-4"
                      >
                        <p className="text-lg font-medium text-lime-200">
                          {value}
                        </p>
                        <p className="mt-1 text-xs text-white/40">{label}</p>
                      </div>
                    ))}
                  </div>
                  <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-2xl border border-white/9 p-4 text-sm leading-6 text-white/65">
                    <input
                      type="checkbox"
                      name="catalogAcknowledged"
                      value="yes"
                      required
                      className="mt-1 size-4 accent-lime-300"
                    />
                    <span>
                      {t(
                        'I understand catalog validation is blocking and setup will not claim success if any built-in package fails verification.',
                        'Ik begrijp dat de cataloguscontrole verplicht is en dat de instelling niet slaagt als een ingebouwd pakket niet correct is.',
                      )}
                    </span>
                  </label>
                </SectionCard>

                <SectionCard
                  id="completion"
                  step={t('06 · Commit', '06 · Afronden')}
                  title={t('Complete setup', 'Instelling afronden')}
                  description={t(
                    'This is one protected transaction. Credentials are cleared from the form after every attempt.',
                    'Alles wordt in één beschermde bewerking opgeslagen. Geheime velden worden na elke poging leeggemaakt.',
                  )}
                  icon={<ShieldCheck aria-hidden="true" size={19} />}
                >
                  <div className="rounded-2xl border border-amber-300/20 bg-amber-300/[0.07] p-4">
                    <div className="flex items-start gap-3">
                      <AlertTriangle
                        aria-hidden="true"
                        size={18}
                        className="mt-0.5 shrink-0 text-amber-200"
                      />
                      <div>
                        <p className="text-sm font-medium text-amber-100">
                          {t(
                            'Backup remains an operator responsibility',
                            'Back-ups blijven de verantwoordelijkheid van de beheerder',
                          )}
                        </p>
                        <p className="mt-1 text-xs leading-5 text-white/50">
                          {t(
                            'After setup, back up PostgreSQL, artifact storage, and the required encryption-key material together. Test restoration before treating the instance as durable.',
                            'Maak na de instelling samen een back-up van PostgreSQL, de bestandsopslag en het vereiste sleutelmateriaal. Test het terugzetten voordat je deze server als duurzaam beschouwt.',
                          )}
                        </p>
                      </div>
                    </div>
                  </div>
                  <label className="mt-4 flex cursor-pointer items-start gap-3 text-sm leading-6 text-white/65">
                    <input
                      type="checkbox"
                      name="backupAcknowledged"
                      value="yes"
                      required
                      className="mt-1 size-4 accent-lime-300"
                    />
                    <span>
                      {t(
                        'I understand setup does not create or verify an operator backup.',
                        'Ik begrijp dat deze instelling geen serverback-up maakt of controleert.',
                      )}
                    </span>
                  </label>

                  <div
                    ref={errorRef}
                    tabIndex={-1}
                    role={submitError ? 'alert' : undefined}
                    aria-live="assertive"
                    className={
                      submitError
                        ? 'mt-5 rounded-2xl border border-red-300/20 bg-red-300/[0.07] p-4 text-sm leading-6 text-red-100'
                        : 'sr-only'
                    }
                  >
                    {submitError}
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-lime-300 px-5 py-3.5 text-sm font-semibold text-black disabled:cursor-wait disabled:opacity-60 sm:w-auto"
                  >
                    {submitting
                      ? t('Completing setup…', 'Instelling afronden…')
                      : t(
                          'Create owner and verify catalog',
                          'Eigenaar aanmaken en catalogus controleren',
                        )}
                    {!submitting && <ArrowRight aria-hidden="true" size={16} />}
                  </button>
                </SectionCard>
              </fieldset>
            </form>
          )}
        </div>
      </div>
    </main>
  )
}
