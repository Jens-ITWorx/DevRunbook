'use client'

import type { RepositoryProfile } from '@devrunbook/repository-intel'
import { useRouter } from 'next/navigation'
import {
  type ChangeEvent,
  type FormEvent,
  useEffect,
  useMemo,
  useState,
} from 'react'
import type { SupportedLocale } from '../presentation/presentation-model'

import styles from './repository-profile-editor.module.css'
import {
  buildRepositorySaveRequest,
  canEnableSafeSuggestion,
  createDefaultRepositoryProfile,
  inferImportMedia,
  invalidateCommandSafety,
  adoptCurrentProfile,
  preserveDraftAfterConflict,
  rebaseLocalProfile,
  validationDetails,
  type RepositoryApiErrorBody as ApiErrorBody,
  type RepositoryValidationDetail as ValidationDetail,
} from './repository-profile-editor-model'

type EditorMode = 'create' | 'edit'
type CreateMode = 'manual' | 'import'
type OptionalPatch<T> = { [Key in keyof T]?: T[Key] | undefined }

export interface RepositoryProfileEditorProps {
  readonly mode: EditorMode
  readonly repositoryId?: string
  readonly initialProfile?: RepositoryProfile
  readonly initialEtag?: string
  readonly locale?: SupportedLocale
}

const editorNl: Readonly<Record<string, string>> = {
  'Creation method': 'Aanmaakmethode',
  Manual: 'Handmatig',
  Import: 'Importeren',
  'Build a governed profile field by field.':
    'Stel een gecontroleerd profiel veld voor veld samen.',
  'Send existing JSON or YAML unchanged for server validation.':
    'Stuur bestaande JSON of YAML ongewijzigd naar de servercontrole.',
  'Atomic import': 'Onafbreekbare import',
  'RepositoryProfile document': 'RepositoryProfile-document',
  'Choose JSON or YAML file': 'Kies een JSON- of YAML-bestand',
  'Or paste the complete document': 'Of plak het volledige document',
  Identity: 'Identiteit',
  'Repository context': 'Projectcontext',
  Governed: 'Gecontroleerd',
  'Display name': 'Weergavenaam',
  'Repository type': 'Projecttype',
  'Default branch': 'Standaardbranch',
  'Captured at': 'Vastgelegd op',
  'Source reference': 'Bronverwijzing',
  Technology: 'Technologie',
  'Stack inventory': 'Technische inventaris',
  'Comma-separated values': 'Waarden gescheiden door komma’s',
  Languages: 'Talen',
  Frameworks: 'Frameworks',
  'Package managers': 'Pakketbeheerders',
  Databases: 'Databases',
  'Deployment types': 'Uitroltypes',
  'Test frameworks': 'Testframeworks',
  Services: 'Diensten',
  Runtimes: 'Runtimes',
  Queues: 'Wachtrijen',
  'CI systems': 'CI-systemen',
  'Inert registry': 'Niet-uitvoerbaar register',
  Commands: 'Commando’s',
  'Add command': 'Commando toevoegen',
  Command: 'Commando',
  'Stable ID': 'Vaste ID',
  Role: 'Rol',
  'Working directory': 'Werkmap',
  'Command text (inert)': 'Commandotekst (wordt niet uitgevoerd)',
  Platform: 'Platform',
  Shell: 'Shell',
  Source: 'Bron',
  'Timeout seconds': 'Time-out in seconden',
  Confidence: 'Zekerheid',
  'Not set': 'Niet ingesteld',
  Evidence: 'Bewijs',
  Notes: 'Notities',
  'Command verified against trusted repository evidence':
    'Commando gecontroleerd aan de hand van vertrouwde projectinformatie',
  'I explicitly reviewed this exact command for agent suggestion':
    'Ik heb exact dit commando beoordeeld voor gebruik als suggestie',
  'Safe for agent suggestion': 'Veilig als suggestie',
  'Remove command': 'Commando verwijderen',
  'Scope boundaries': 'Bereikgrenzen',
  'Repository paths': 'Projectpaden',
  'Repository-relative, comma-separated':
    'Relatief aan het project, gescheiden door komma’s',
  'Application roots': 'Hoofdmappen van applicatie',
  'Test roots': 'Testmappen',
  'Documentation roots': 'Documentatiemappen',
  'Generated paths': 'Gegenereerde paden',
  'Protected paths': 'Beschermde paden',
  'Excluded paths': 'Uitgesloten paden',
  'Package roots': 'Pakketmappen',
  'Service roots': 'Dienstenmappen',
  'Runtime data paths': 'Paden met runtimegegevens',
  'Ignored paths': 'Genegeerde paden',
  Guardrails: 'Veiligheidsgrenzen',
  'Policies and required validation': 'Beleid en verplichte controles',
  'New dependencies': 'Nieuwe afhankelijkheden',
  'Git write': 'Git-schrijfrechten',
  Migrations: 'Migraties',
  'Network access': 'Netwerktoegang',
  'Production data': 'Productiegegevens',
  'Required validation roles': 'Verplichte controlestappen',
  'Preserve backward compatibility': 'Achterwaartse compatibiliteit behouden',
  'Documentation required': 'Documentatie verplicht',
  'Preserved evidence': 'Bewaard bewijs',
  'Source facts and manual overrides': 'Bronfeiten en handmatige correcties',
  'Read-only': 'Alleen-lezen',
  'Source facts': 'Bronfeiten',
  'Manual overrides': 'Handmatige correcties',
  'Review server validation': 'Controleer de servermelding',
  'Your unsaved local profile': 'Je niet-opgeslagen lokale profiel',
  'Current server profile': 'Huidig serverprofiel',
  'Adopt current and discard local':
    'Huidige versie nemen en lokale wijzigingen verwijderen',
  'Rebase reviewed local draft': 'Beoordeeld lokaal concept opnieuw baseren',
  'Unsaved changes': 'Niet-opgeslagen wijzigingen',
  'Ready to create': 'Klaar om aan te maken',
  'Saving…': 'Opslaan…',
  'Create repository': 'Project aanmaken',
  'Save immutable revision': 'Onveranderlijke revisie opslaan',
}

const enumNl: Readonly<Record<string, string>> = {
  'single-app': 'één applicatie',
  monorepo: 'monorepo',
  library: 'bibliotheek',
  infrastructure: 'infrastructuur',
  mixed: 'gemengd',
  unknown: 'onbekend',
  install: 'installeren',
  'format-check': 'opmaak controleren',
  lint: 'lintcontrole',
  typecheck: 'typecontrole',
  'unit-test': 'unittest',
  'integration-test': 'integratietest',
  'end-to-end-test': 'eind-tot-eindtest',
  build: 'bouwen',
  'dev-start': 'ontwikkelserver starten',
  'smoke-test': 'rooktest',
  'migration-status': 'migratiestatus',
  'migration-apply': 'migratie uitvoeren',
  'security-scan': 'beveiligingsscan',
  'dependency-audit': 'afhankelijkheden controleren',
  any: 'elk',
  container: 'container',
  auto: 'automatisch',
  manual: 'handmatig',
  manifest: 'manifest',
  documentation: 'documentatie',
  inferred: 'afgeleid',
  low: 'laag',
  medium: 'middel',
  high: 'hoog',
  allowed: 'toegestaan',
  justify: 'motiveren',
  'approval-required': 'goedkeuring vereist',
  forbidden: 'verboden',
  none: 'geen',
  'local-commit': 'lokale commit',
  'push-with-approval': 'push met goedkeuring',
  'plan-only': 'alleen plannen',
  'reversible-only': 'alleen omkeerbaar',
  'allowed-with-backup': 'toegestaan met back-up',
  'read-only-approved-hosts': 'alleen-lezen naar goedgekeurde hosts',
  'allowed-with-approval': 'toegestaan met goedkeuring',
  'read-only-redacted': 'alleen-lezen en afgeschermd',
}

const roles = [
  'install',
  'format',
  'format-check',
  'lint',
  'typecheck',
  'unit-test',
  'integration-test',
  'end-to-end-test',
  'build',
  'dev-start',
  'smoke-test',
  'migration-status',
  'migration-apply',
  'security-scan',
  'dependency-audit',
] as const

const stackFields = [
  ['languages', 'Languages'],
  ['frameworks', 'Frameworks'],
  ['packageManagers', 'Package managers'],
  ['databases', 'Databases'],
  ['deploymentTypes', 'Deployment types'],
  ['testFrameworks', 'Test frameworks'],
  ['services', 'Services'],
  ['runtimes', 'Runtimes'],
  ['queues', 'Queues'],
  ['ciSystems', 'CI systems'],
] as const

const pathFields = [
  ['applicationRoots', 'Application roots'],
  ['testRoots', 'Test roots'],
  ['documentationRoots', 'Documentation roots'],
  ['generated', 'Generated paths'],
  ['protected', 'Protected paths'],
  ['excluded', 'Excluded paths'],
  ['packageRoots', 'Package roots'],
  ['serviceRoots', 'Service roots'],
  ['dataRuntime', 'Runtime data paths'],
  ['ignored', 'Ignored paths'],
] as const

const emptyCommand: RepositoryProfile['spec']['commands'][number] = {
  id: 'verify',
  role: 'unit-test',
  command: 'pnpm test',
  workingDirectory: '.',
  platform: 'any',
  shell: 'auto',
  source: 'manual',
  confirmed: false,
  safeForAgentSuggestion: false,
}

function values(text: string): string[] {
  return text
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
}

function valueList(value: readonly string[] | undefined): string {
  return value?.join(', ') ?? ''
}

async function errorBody(response: Response): Promise<ApiErrorBody> {
  try {
    return (await response.json()) as ApiErrorBody
  } catch {
    return { error: { message: 'The server returned an unreadable error.' } }
  }
}

export function RepositoryProfileEditor({
  mode,
  repositoryId,
  initialProfile,
  initialEtag,
  locale = 'en',
}: RepositoryProfileEditorProps) {
  const tr = (text: string) =>
    locale === 'nl' ? (editorNl[text] ?? text) : text
  const enumLabel = (value: string) =>
    locale === 'nl' ? (enumNl[value] ?? value) : value
  const router = useRouter()
  const [createMode, setCreateMode] = useState<CreateMode>('manual')
  const [profile, setProfile] = useState<RepositoryProfile>(
    initialProfile ?? createDefaultRepositoryProfile(),
  )
  const [etag, setEtag] = useState(initialEtag ?? '')
  const [reviewedCommands, setReviewedCommands] = useState<Set<number>>(
    new Set(),
  )
  const [importText, setImportText] = useState('')
  const [importFileBytes, setImportFileBytes] =
    useState<Uint8Array<ArrayBuffer> | null>(null)
  const [importName, setImportName] = useState('pasted-profile.yaml')
  const [importType, setImportType] = useState('application/yaml')
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [issues, setIssues] = useState<readonly ValidationDetail[]>([])
  const [message, setMessage] = useState('')
  const [conflict, setConflict] = useState<ValidationDetail | null>(null)
  const [conflictProfile, setConflictProfile] =
    useState<RepositoryProfile | null>(null)
  const [conflictEtag, setConflictEtag] = useState('')

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!dirty) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const importMedia = useMemo(
    () => inferImportMedia(importName, importType, importText),
    [importName, importText, importType],
  )
  const importBytes = useMemo(
    () =>
      importFileBytes?.byteLength ??
      new TextEncoder().encode(importText).byteLength,
    [importFileBytes, importText],
  )

  function change(next: RepositoryProfile) {
    setProfile(next)
    setDirty(true)
    setIssues([])
    setConflict(null)
    setConflictProfile(null)
  }

  function updateMetadata(patch: OptionalPatch<RepositoryProfile['metadata']>) {
    const metadata = { ...profile.metadata } as Record<string, unknown>
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) delete metadata[key]
      else metadata[key] = value
    }
    change({
      ...profile,
      metadata: metadata as unknown as RepositoryProfile['metadata'],
    })
  }

  function updateSpec(patch: OptionalPatch<RepositoryProfile['spec']>) {
    const spec = { ...profile.spec } as Record<string, unknown>
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) delete spec[key]
      else spec[key] = value
    }
    change({
      ...profile,
      spec: spec as unknown as RepositoryProfile['spec'],
    })
  }

  function updateCommand(
    index: number,
    patch: OptionalPatch<RepositoryProfile['spec']['commands'][number]>,
  ) {
    const safeToggleOnly =
      Object.keys(patch).length === 1 && 'safeForAgentSuggestion' in patch
    if (!safeToggleOnly) {
      patch = { ...patch, safeForAgentSuggestion: false }
      setReviewedCommands((current) => {
        const next = new Set(current)
        next.delete(index)
        return next
      })
    }
    const commands = [...profile.spec.commands]
    const command = { ...commands[index] } as Record<string, unknown>
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) delete command[key]
      else command[key] = value
    }
    const updated =
      command as unknown as RepositoryProfile['spec']['commands'][number]
    commands[index] = safeToggleOnly
      ? updated
      : invalidateCommandSafety(updated)
    updateSpec({ commands })
  }

  function removeCommand(index: number) {
    setReviewedCommands(new Set())
    updateSpec({
      commands: profile.spec.commands
        .filter((_, itemIndex) => itemIndex !== index)
        .map((command) => ({ ...command, safeForAgentSuggestion: false })),
    })
  }

  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return
    setImportName(file.name)
    setImportType(file.type)
    const bytes = new Uint8Array(await file.arrayBuffer())
    setImportFileBytes(bytes)
    setImportText(new TextDecoder().decode(bytes))
    setDirty(true)
    setIssues([])
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setIssues([])
    setMessage('')
    setConflict(null)
    try {
      const importing = mode === 'create' && createMode === 'import'
      if (importing && importBytes === 0) {
        setIssues([
          {
            path: '/',
            message:
              locale === 'nl'
                ? 'Kies een bestand of plak een profiel.'
                : 'Choose a file or paste a profile.',
          },
        ])
        return
      }
      const request = buildRepositorySaveRequest({
        mode,
        profile,
        etag,
        createMode,
        importText,
        ...(importFileBytes ? { importBody: importFileBytes.buffer } : {}),
        importContentType: importMedia.contentType,
        ...(repositoryId ? { repositoryId } : {}),
      })
      const response = await fetch(request.url, request)
      if (!response.ok) {
        const body = await errorBody(response)
        const details = validationDetails(body)
        setIssues(details)
        if (response.status === 409) {
          preserveDraftAfterConflict(profile)
          setConflict(details[0] ?? null)
          try {
            const current = await fetch(
              `/api/v1/repositories/${repositoryId}/profile`,
              { headers: { accept: 'application/json' } },
            )
            if (current.ok) {
              const envelope = (await current.json()) as {
                readonly profile: RepositoryProfile
              }
              setConflictProfile(envelope.profile)
              setConflictEtag(
                current.headers.get('etag') ?? details[0]?.currentEtag ?? '',
              )
            }
          } catch {
            // The conflict remains visible; rebase is disabled until current can be loaded.
          }
        }
        return
      }
      const result = (await response.json()) as {
        readonly repository?: { readonly id: string }
        readonly revision?: number
        readonly profile?: RepositoryProfile
        readonly currentProfile?: { readonly revision: number }
      }
      const nextEtag = response.headers.get('etag')
      if (nextEtag) setEtag(nextEtag)
      setDirty(false)
      if (mode === 'create' && result.repository) {
        router.push(`/repositories/${result.repository.id}`)
        return
      }
      setMessage(
        response.status === 201
          ? locale === 'nl'
            ? `Revisie ${result.revision ?? 'nieuw'} opgeslagen.`
            : `Revision ${result.revision ?? 'new'} saved.`
          : locale === 'nl'
            ? `Geen inhoudelijke wijziging; revisie ${result.revision ?? profile.metadata.revision} blijft actueel.`
            : `No content change; revision ${result.revision ?? profile.metadata.revision} remains current.`,
      )
      if (result.profile) setProfile(result.profile)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className={styles.editor} onSubmit={submit} noValidate>
      {mode === 'create' ? (
        <fieldset className={styles.modePicker}>
          <legend>{tr('Creation method')}</legend>
          <label>
            <input
              type="radio"
              name="create-mode"
              checked={createMode === 'manual'}
              onChange={() => setCreateMode('manual')}
            />
            <span>
              <strong>{tr('Manual')}</strong>
              <small>{tr('Build a governed profile field by field.')}</small>
            </span>
          </label>
          <label>
            <input
              type="radio"
              name="create-mode"
              checked={createMode === 'import'}
              onChange={() => setCreateMode('import')}
            />
            <span>
              <strong>{tr('Import')}</strong>
              <small>
                {tr(
                  'Send existing JSON or YAML unchanged for server validation.',
                )}
              </small>
            </span>
          </label>
        </fieldset>
      ) : null}

      {mode === 'create' && createMode === 'import' ? (
        <section className={styles.section} aria-labelledby="import-heading">
          <div className={styles.sectionHeading}>
            <div>
              <p>{tr('Atomic import')}</p>
              <h2 id="import-heading">{tr('RepositoryProfile document')}</h2>
            </div>
            <span className={styles.badge}>
              {importMedia.format} · {importBytes.toLocaleString()} bytes
            </span>
          </div>
          <label className={styles.fileField}>
            <span>{tr('Choose JSON or YAML file')}</span>
            <input
              type="file"
              accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml"
              onChange={selectFile}
            />
          </label>
          <label>
            <span>{tr('Or paste the complete document')}</span>
            <textarea
              className={styles.codeArea}
              rows={20}
              value={importText}
              onChange={(event) => {
                setImportText(event.target.value)
                setImportFileBytes(null)
                setDirty(true)
              }}
              spellCheck={false}
              placeholder={
                'apiVersion: devrunbook.io/v1alpha1\nkind: RepositoryProfile\n…'
              }
            />
          </label>
          <p className={styles.note}>
            {locale === 'nl'
              ? 'De browser wijzigt dit document niet. De server voegt bronmetadata toe, controleert het volledige profiel en maakt identiteit en revisie samen aan.'
              : 'The browser does not reinterpret this document. The server applies source metadata, validates the complete profile and creates identity plus revision atomically.'}
          </p>
        </section>
      ) : (
        <>
          <section
            className={styles.section}
            aria-labelledby="identity-heading"
          >
            <div className={styles.sectionHeading}>
              <div>
                <p>{tr('Identity')}</p>
                <h2 id="identity-heading">{tr('Repository context')}</h2>
              </div>
              <span className={styles.badge}>{tr('Governed')}</span>
            </div>
            <div className={styles.gridThree}>
              <label>
                <span>{tr('Display name')}</span>
                <input
                  required
                  maxLength={120}
                  value={profile.metadata.name}
                  onChange={(event) =>
                    updateMetadata({ name: event.target.value })
                  }
                />
              </label>
              <label>
                <span>{tr('Repository type')}</span>
                <select
                  value={profile.spec.repositoryType}
                  onChange={(event) =>
                    updateSpec({
                      repositoryType: event.target
                        .value as RepositoryProfile['spec']['repositoryType'],
                    })
                  }
                >
                  {[
                    'single-app',
                    'monorepo',
                    'library',
                    'infrastructure',
                    'mixed',
                    'unknown',
                  ].map((value) => (
                    <option key={value} value={value}>
                      {enumLabel(value)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{tr('Default branch')}</span>
                <input
                  value={profile.spec.defaultBranch ?? ''}
                  onChange={(event) =>
                    updateSpec({
                      defaultBranch: event.target.value || undefined,
                    })
                  }
                />
              </label>
              <label>
                <span>{tr('Captured at')}</span>
                <input
                  type="datetime-local"
                  value={(profile.metadata.capturedAt ?? '').slice(0, 16)}
                  onChange={(event) =>
                    updateMetadata({
                      capturedAt: event.target.value
                        ? new Date(event.target.value).toISOString()
                        : undefined,
                    })
                  }
                />
              </label>
              <label className={styles.spanTwo}>
                <span>{tr('Source reference')}</span>
                <input
                  value={profile.metadata.sourceReference ?? ''}
                  onChange={(event) =>
                    updateMetadata({
                      sourceReference: event.target.value || undefined,
                    })
                  }
                  placeholder={
                    locale === 'nl'
                      ? 'Project-URL, branch, commit of bewijsverwijzing'
                      : 'Repository URL, branch, commit or evidence reference'
                  }
                />
              </label>
            </div>
          </section>

          <section className={styles.section} aria-labelledby="stack-heading">
            <div className={styles.sectionHeading}>
              <div>
                <p>{tr('Technology')}</p>
                <h2 id="stack-heading">{tr('Stack inventory')}</h2>
              </div>
              <small>{tr('Comma-separated values')}</small>
            </div>
            <div className={styles.gridTwo}>
              {stackFields.map(([key, label]) => (
                <label key={key}>
                  <span>{tr(label)}</span>
                  <input
                    value={valueList(profile.spec.stack[key])}
                    onChange={(event) =>
                      updateSpec({
                        stack: {
                          ...profile.spec.stack,
                          [key]: values(event.target.value),
                        },
                      })
                    }
                  />
                </label>
              ))}
            </div>
          </section>

          <section
            className={styles.section}
            aria-labelledby="commands-heading"
          >
            <div className={styles.sectionHeading}>
              <div>
                <p>{tr('Inert registry')}</p>
                <h2 id="commands-heading">{tr('Commands')}</h2>
              </div>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() =>
                  updateSpec({
                    commands: [
                      ...profile.spec.commands,
                      {
                        ...emptyCommand,
                        id: `command-${profile.spec.commands.length + 1}`,
                      },
                    ],
                  })
                }
              >
                {tr('Add command')}
              </button>
            </div>
            <p className={styles.note}>
              {locale === 'nl'
                ? 'Commando’s worden alleen als beoordeelde taakcontext opgeslagen. DevRunbook voert of test ze niet.'
                : 'Commands are stored as reviewed prompt context. DevRunbook does not run or test them.'}
            </p>
            <div className={styles.commandList}>
              {profile.spec.commands.map((command, index) => (
                <fieldset
                  className={styles.command}
                  key={`${command.id}-${index}`}
                >
                  <legend>
                    {tr('Command')} {index + 1}
                  </legend>
                  <div className={styles.gridThree}>
                    <label>
                      <span>{tr('Stable ID')}</span>
                      <input
                        value={command.id}
                        onChange={(event) =>
                          updateCommand(index, { id: event.target.value })
                        }
                      />
                    </label>
                    <label>
                      <span>{tr('Role')}</span>
                      <select
                        value={command.role}
                        onChange={(event) =>
                          updateCommand(index, {
                            role: event.target.value as typeof command.role,
                          })
                        }
                      >
                        {roles.map((role) => (
                          <option key={role} value={role}>
                            {enumLabel(role)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>{tr('Working directory')}</span>
                      <input
                        value={command.workingDirectory}
                        onChange={(event) =>
                          updateCommand(index, {
                            workingDirectory: event.target.value,
                          })
                        }
                      />
                    </label>
                    <label className={styles.spanThree}>
                      <span>{tr('Command text (inert)')}</span>
                      <input
                        className={styles.mono}
                        value={command.command}
                        onChange={(event) =>
                          updateCommand(index, { command: event.target.value })
                        }
                      />
                    </label>
                    <label>
                      <span>{tr('Platform')}</span>
                      <select
                        value={command.platform}
                        onChange={(event) =>
                          updateCommand(index, {
                            platform: event.target
                              .value as typeof command.platform,
                          })
                        }
                      >
                        {['any', 'linux', 'windows', 'macos', 'container'].map(
                          (value) => (
                            <option key={value} value={value}>
                              {enumLabel(value)}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                    <label>
                      <span>{tr('Shell')}</span>
                      <select
                        value={command.shell}
                        onChange={(event) =>
                          updateCommand(index, {
                            shell: event.target.value as typeof command.shell,
                          })
                        }
                      >
                        {['auto', 'sh', 'bash', 'pwsh', 'cmd'].map((value) => (
                          <option key={value} value={value}>
                            {enumLabel(value)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>{tr('Source')}</span>
                      <select
                        value={command.source}
                        onChange={(event) =>
                          updateCommand(index, {
                            source: event.target.value as typeof command.source,
                          })
                        }
                      >
                        {[
                          'manual',
                          'manifest',
                          'documentation',
                          'gitea',
                          'inferred',
                        ].map((value) => (
                          <option key={value} value={value}>
                            {enumLabel(value)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>{tr('Timeout seconds')}</span>
                      <input
                        type="number"
                        min={1}
                        value={command.timeoutSeconds ?? ''}
                        onChange={(event) =>
                          updateCommand(index, {
                            timeoutSeconds: event.target.value
                              ? Number(event.target.value)
                              : undefined,
                          })
                        }
                      />
                    </label>
                    <label>
                      <span>{tr('Confidence')}</span>
                      <select
                        value={command.confidence ?? ''}
                        onChange={(event) =>
                          updateCommand(index, {
                            confidence: (event.target.value ||
                              undefined) as typeof command.confidence,
                          })
                        }
                      >
                        <option value="">{tr('Not set')}</option>
                        {['low', 'medium', 'high'].map((value) => (
                          <option key={value} value={value}>
                            {enumLabel(value)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>{tr('Evidence')}</span>
                      <input
                        value={valueList(command.evidence)}
                        onChange={(event) =>
                          updateCommand(index, {
                            evidence: values(event.target.value),
                          })
                        }
                      />
                    </label>
                    <label className={styles.spanThree}>
                      <span>{tr('Notes')}</span>
                      <input
                        value={command.notes ?? ''}
                        onChange={(event) =>
                          updateCommand(index, {
                            notes: event.target.value || undefined,
                          })
                        }
                      />
                    </label>
                  </div>
                  <div className={styles.confirmations}>
                    <label>
                      <input
                        type="checkbox"
                        checked={command.confirmed}
                        onChange={(event) =>
                          updateCommand(index, {
                            confirmed: event.target.checked,
                            ...(!event.target.checked
                              ? { safeForAgentSuggestion: false }
                              : {}),
                          })
                        }
                      />
                      {tr(
                        'Command verified against trusted repository evidence',
                      )}
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={reviewedCommands.has(index)}
                        onChange={(event) =>
                          setReviewedCommands((current) => {
                            const next = new Set(current)
                            if (event.target.checked) next.add(index)
                            else next.delete(index)
                            return next
                          })
                        }
                      />
                      {tr(
                        'I explicitly reviewed this exact command for agent suggestion',
                      )}
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={command.safeForAgentSuggestion}
                        disabled={
                          !canEnableSafeSuggestion(
                            command,
                            reviewedCommands.has(index),
                          )
                        }
                        onChange={(event) =>
                          updateCommand(index, {
                            safeForAgentSuggestion: event.target.checked,
                          })
                        }
                      />
                      {tr('Safe for agent suggestion')}
                    </label>
                  </div>
                  <button
                    type="button"
                    className={styles.dangerButton}
                    onClick={() => removeCommand(index)}
                  >
                    {tr('Remove command')}
                  </button>
                </fieldset>
              ))}
            </div>
          </section>

          <section className={styles.section} aria-labelledby="paths-heading">
            <div className={styles.sectionHeading}>
              <div>
                <p>{tr('Scope boundaries')}</p>
                <h2 id="paths-heading">{tr('Repository paths')}</h2>
              </div>
              <small>{tr('Repository-relative, comma-separated')}</small>
            </div>
            <div className={styles.gridTwo}>
              {pathFields.map(([key, label]) => (
                <label key={key}>
                  <span>{tr(label)}</span>
                  <input
                    value={valueList(profile.spec.paths[key])}
                    onChange={(event) =>
                      updateSpec({
                        paths: {
                          ...profile.spec.paths,
                          [key]: values(event.target.value),
                        },
                      })
                    }
                  />
                </label>
              ))}
            </div>
          </section>

          <section
            className={styles.section}
            aria-labelledby="policies-heading"
          >
            <div className={styles.sectionHeading}>
              <div>
                <p>{tr('Guardrails')}</p>
                <h2 id="policies-heading">
                  {tr('Policies and required validation')}
                </h2>
              </div>
            </div>
            <div className={styles.gridThree}>
              <label>
                <span>{tr('New dependencies')}</span>
                <select
                  value={profile.spec.policies.newDependencies}
                  onChange={(event) =>
                    updateSpec({
                      policies: {
                        ...profile.spec.policies,
                        newDependencies: event.target
                          .value as RepositoryProfile['spec']['policies']['newDependencies'],
                      },
                    })
                  }
                >
                  {['allowed', 'justify', 'approval-required', 'forbidden'].map(
                    (value) => (
                      <option key={value} value={value}>
                        {enumLabel(value)}
                      </option>
                    ),
                  )}
                </select>
              </label>
              <label>
                <span>{tr('Git write')}</span>
                <select
                  value={profile.spec.policies.gitWrite}
                  onChange={(event) =>
                    updateSpec({
                      policies: {
                        ...profile.spec.policies,
                        gitWrite: event.target
                          .value as RepositoryProfile['spec']['policies']['gitWrite'],
                      },
                    })
                  }
                >
                  {['none', 'local-commit', 'push-with-approval'].map(
                    (value) => (
                      <option key={value} value={value}>
                        {enumLabel(value)}
                      </option>
                    ),
                  )}
                </select>
              </label>
              <label>
                <span>{tr('Migrations')}</span>
                <select
                  value={profile.spec.policies.migrations}
                  onChange={(event) =>
                    updateSpec({
                      policies: {
                        ...profile.spec.policies,
                        migrations: event.target
                          .value as RepositoryProfile['spec']['policies']['migrations'],
                      },
                    })
                  }
                >
                  {[
                    'forbidden',
                    'plan-only',
                    'reversible-only',
                    'allowed-with-backup',
                  ].map((value) => (
                    <option key={value} value={value}>
                      {enumLabel(value)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{tr('Network access')}</span>
                <select
                  value={profile.spec.policies.networkAccess}
                  onChange={(event) =>
                    updateSpec({
                      policies: {
                        ...profile.spec.policies,
                        networkAccess: event.target
                          .value as RepositoryProfile['spec']['policies']['networkAccess'],
                      },
                    })
                  }
                >
                  {[
                    'forbidden',
                    'read-only-approved-hosts',
                    'allowed-with-approval',
                  ].map((value) => (
                    <option key={value} value={value}>
                      {enumLabel(value)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{tr('Production data')}</span>
                <select
                  value={profile.spec.policies.productionDataAccess}
                  onChange={(event) =>
                    updateSpec({
                      policies: {
                        ...profile.spec.policies,
                        productionDataAccess: event.target
                          .value as RepositoryProfile['spec']['policies']['productionDataAccess'],
                      },
                    })
                  }
                >
                  {['forbidden', 'read-only-redacted', 'approval-required'].map(
                    (value) => (
                      <option key={value} value={value}>
                        {enumLabel(value)}
                      </option>
                    ),
                  )}
                </select>
              </label>
              <label>
                <span>{tr('Required validation roles')}</span>
                <input
                  value={valueList(
                    profile.spec.policies.requiredValidationRoles,
                  )}
                  onChange={(event) =>
                    updateSpec({
                      policies: {
                        ...profile.spec.policies,
                        requiredValidationRoles: values(
                          event.target.value,
                        ) as NonNullable<
                          RepositoryProfile['spec']['policies']['requiredValidationRoles']
                        >,
                      },
                    })
                  }
                />
              </label>
            </div>
            <div className={styles.confirmations}>
              <label>
                <input
                  type="checkbox"
                  checked={profile.spec.policies.preserveBackwardCompatibility}
                  onChange={(event) =>
                    updateSpec({
                      policies: {
                        ...profile.spec.policies,
                        preserveBackwardCompatibility: event.target.checked,
                      },
                    })
                  }
                />
                {tr('Preserve backward compatibility')}
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={profile.spec.policies.documentationRequired}
                  onChange={(event) =>
                    updateSpec({
                      policies: {
                        ...profile.spec.policies,
                        documentationRequired: event.target.checked,
                      },
                    })
                  }
                />
                {tr('Documentation required')}
              </label>
            </div>
          </section>

          <section
            className={styles.section}
            aria-labelledby="observations-heading"
          >
            <div className={styles.sectionHeading}>
              <div>
                <p>{tr('Preserved evidence')}</p>
                <h2 id="observations-heading">
                  {tr('Source facts and manual overrides')}
                </h2>
              </div>
              <span className={styles.badge}>{tr('Read-only')}</span>
            </div>
            <p className={styles.note}>
              {locale === 'nl'
                ? 'Wijzigingen hierboven bewaren deze observaties. Importeer projectinformatie opnieuw om bronfeiten te wijzigen; handmatige correcties bewaren zowel de waargenomen als gekozen waarde.'
                : 'Edits above preserve these observations. Re-import repository evidence to change source facts; manual overrides retain both observed and chosen values.'}
            </p>
            <div className={styles.gridTwo}>
              <details>
                <summary>
                  {tr('Source facts')} ({profile.spec.sourceFacts?.length ?? 0})
                </summary>
                <pre>
                  {JSON.stringify(profile.spec.sourceFacts ?? [], null, 2)}
                </pre>
              </details>
              <details>
                <summary>
                  {tr('Manual overrides')} (
                  {profile.spec.manualOverrides?.length ?? 0})
                </summary>
                <pre>
                  {JSON.stringify(profile.spec.manualOverrides ?? [], null, 2)}
                </pre>
              </details>
            </div>
          </section>
        </>
      )}

      {issues.length ? (
        <section
          className={styles.errors}
          aria-labelledby="validation-heading"
          role="alert"
        >
          <h2 id="validation-heading">{tr('Review server validation')}</h2>
          <ul>
            {issues.map((issue, index) => (
              <li key={`${issue.path}-${index}`}>
                <code>{issue.path}</code>
                <strong>{issue.message}</strong>
                {issue.remediation ? <span>{issue.remediation}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {conflict ? (
        <section className={styles.conflict} aria-live="assertive">
          <p>
            <strong>
              {locale === 'nl'
                ? 'Je lokale waarden zijn bewaard.'
                : 'Your local values are preserved.'}
            </strong>{' '}
            {locale === 'nl'
              ? 'De server staat nu op revisie'
              : 'The server is now at revision'}{' '}
            {conflict.currentRevision ??
              (locale === 'nl' ? 'onbekend' : 'unknown')}{' '}
            {locale === 'nl' ? 'met ETag' : 'with ETag'}{' '}
            <code>
              {conflict.currentEtag ??
                (locale === 'nl' ? 'niet beschikbaar' : 'unavailable')}
            </code>
            .
          </p>
          {conflictProfile ? (
            <div className={styles.compare}>
              <details open>
                <summary>{tr('Your unsaved local profile')}</summary>
                <pre>{JSON.stringify(profile, null, 2)}</pre>
              </details>
              <details open>
                <summary>{tr('Current server profile')}</summary>
                <pre>{JSON.stringify(conflictProfile, null, 2)}</pre>
              </details>
            </div>
          ) : (
            <p>
              {locale === 'nl'
                ? 'De huidige serverinhoud kon niet worden geladen. Je lokale concept bleef onaangeroerd; probeer deze pagina opnieuw voordat je opnieuw baseert.'
                : 'Current server content could not be loaded. Your local draft remains untouched; retry this page before rebasing.'}
            </p>
          )}
          <div className={styles.confirmations}>
            <button
              type="button"
              className={styles.dangerButton}
              disabled={!conflictProfile}
              onClick={() => {
                if (!conflictProfile) return
                const adopted = adoptCurrentProfile(conflictProfile)
                setProfile(adopted.profile)
                setEtag(conflictEtag)
                setDirty(adopted.dirty)
                setConflict(null)
                setConflictProfile(null)
                setMessage(
                  'Current server revision adopted; local edits were discarded.',
                )
              }}
            >
              {tr('Adopt current and discard local')}
            </button>
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={!conflictProfile || !conflictEtag}
              onClick={() => {
                if (!conflictEtag) return
                const rebased = rebaseLocalProfile(profile, conflictEtag)
                setProfile(rebased.profile)
                setEtag(rebased.etag)
                setDirty(rebased.dirty)
                setConflict(null)
                setConflictProfile(null)
                setMessage(
                  'Local draft rebased onto the reviewed current ETag. Save again when ready.',
                )
              }}
            >
              {tr('Rebase reviewed local draft')}
            </button>
          </div>
        </section>
      ) : null}
      {message ? (
        <p className={styles.success} role="status">
          {message}
        </p>
      ) : null}

      <footer className={styles.actions}>
        <p>
          {dirty
            ? tr('Unsaved changes')
            : mode === 'edit'
              ? `Current ETag ${etag}`
              : tr('Ready to create')}
        </p>
        <button className={styles.primaryButton} type="submit" disabled={busy}>
          {busy
            ? tr('Saving…')
            : mode === 'create'
              ? tr('Create repository')
              : tr('Save immutable revision')}
        </button>
      </footer>
    </form>
  )
}
