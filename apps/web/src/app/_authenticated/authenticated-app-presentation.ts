import type {
  ActorPresentation,
  AppNavigationItem,
  WorkspaceOption,
} from '../../components/shell/shell-types'
import type { CommandPaletteItem } from '../../components/command-palette/command-model'
import type {
  PresentationMode,
  SupportedLocale,
} from '../../components/presentation/presentation-model'

export interface AuthenticatedShellActor {
  readonly workspaceId: string
  readonly workspaceRole: 'owner' | 'editor' | 'viewer'
  readonly displayName?: string
  readonly email?: string
  readonly mode?: PresentationMode
  readonly locale?: SupportedLocale
  readonly workspaces?: readonly WorkspaceOption[]
}

export interface AuthenticatedShellPresentation {
  readonly navigation: readonly AppNavigationItem[]
  readonly workspaces: readonly WorkspaceOption[]
  readonly activeWorkspaceId: string
  readonly actor: ActorPresentation
}

export const authenticatedNavigation: readonly AppNavigationItem[] = [
  { id: 'home', label: 'Start', href: '/start', mobile: true },
  { id: 'library', label: 'Library', href: '/library', mobile: true },
  { id: 'collections', label: 'Collections', href: '/collections' },
  {
    id: 'repositories',
    label: 'Repositories',
    href: '/repositories',
    mobile: true,
  },
  {
    id: 'compose',
    label: 'Compose',
    href: '/composer/new',
    mobile: true,
  },
  {
    id: 'prompt-lab',
    label: 'Prompt Lab',
    href: '/prompt-lab',
  },
  {
    id: 'operations',
    label: 'Operations',
    href: '/operations',
  },
  {
    id: 'settings',
    label: 'Settings',
    href: '/settings/integrations',
  },
]

const expertNavigationLabelsNl: Readonly<Record<string, string>> = {
  home: 'Start',
  library: 'Taakbibliotheek',
  collections: 'Verzamelingen',
  repositories: 'Projecten',
  compose: 'Taak opstellen',
  'prompt-lab': 'Prompt Lab',
  operations: 'Activiteit en taken',
  settings: 'Instellingen',
}

const simpleNavigationByLocale: Readonly<
  Record<SupportedLocale, readonly AppNavigationItem[]>
> = {
  en: [
    { id: 'home', label: 'New task', href: '/start', mobile: true },
    { id: 'runs', label: 'Tasks', href: '/runs', mobile: true },
    {
      id: 'repositories',
      label: 'Projects',
      href: '/repositories',
      mobile: true,
    },
    { id: 'library', label: 'Task library', href: '/library', mobile: true },
    { id: 'settings', label: 'Settings', href: '/settings/integrations' },
  ],
  nl: [
    { id: 'home', label: 'Nieuwe taak', href: '/start', mobile: true },
    { id: 'runs', label: 'Taken', href: '/runs', mobile: true },
    {
      id: 'repositories',
      label: 'Projecten',
      href: '/repositories',
      mobile: true,
    },
    { id: 'library', label: 'Taakbibliotheek', href: '/library', mobile: true },
    { id: 'settings', label: 'Instellingen', href: '/settings/integrations' },
  ],
}

export const authenticatedCommands: readonly CommandPaletteItem[] = [
  {
    id: 'home',
    label: 'Start a task',
    description: 'Choose a project and what you want to do',
    href: '/start',
    keywords: ['home', 'dashboard', 'quick start'],
  },
  {
    id: 'library',
    label: 'Open Library',
    description: 'Search and filter governed playbooks',
    href: '/library',
    keywords: ['catalog', 'playbooks'],
  },
  {
    id: 'repositories',
    label: 'Open Repositories',
    description: 'Review reusable repository context and constraints',
    href: '/repositories',
    keywords: ['profiles', 'commands', 'paths'],
  },
  {
    id: 'collections',
    label: 'Open Collections',
    description: 'Organize accessible playbooks into personal named sets',
    href: '/collections',
    keywords: ['library', 'saved', 'groups'],
  },
  {
    id: 'compose',
    label: 'Start a composition',
    description: 'Select a playbook and repository context',
    href: '/composer/new',
    keywords: ['prompt', 'run pack'],
  },
  {
    id: 'prompt-lab',
    label: 'Open Prompt Lab',
    description: 'Import, inspect and govern private playbook packages',
    href: '/prompt-lab',
    keywords: ['packages', 'authoring', 'evaluation', 'publish'],
  },
  {
    id: 'operations',
    label: 'Open Operations',
    description: 'Inspect worker jobs, safe failures and audit history',
    href: '/operations',
    keywords: ['jobs', 'queue', 'audit', 'health'],
  },
  {
    id: 'settings-integrations',
    label: 'Open Integrations',
    description: 'Review read-only forge connections and capability health',
    href: '/settings/integrations',
    keywords: ['settings', 'gitea', 'connections'],
  },
]

const commandCopy: Readonly<
  Record<
    SupportedLocale,
    Readonly<Record<string, Pick<CommandPaletteItem, 'label' | 'description'>>>
  >
> = {
  en: {},
  nl: {
    home: {
      label: 'Nieuwe taak',
      description: 'Kies een project en beschrijf wat je wilt bereiken',
    },
    library: {
      label: 'Taakbibliotheek openen',
      description: 'Zoek een veilig en herbruikbaar taaktype',
    },
    repositories: {
      label: 'Projecten openen',
      description: 'Bekijk projectgegevens, grenzen en synchronisatiestatus',
    },
    collections: {
      label: 'Verzamelingen openen',
      description: 'Groepeer bewaarde taaktypes',
    },
    compose: {
      label: 'Geavanceerde taak opstellen',
      description: 'Kies zelf een taaktype en projectcontext',
    },
    'prompt-lab': {
      label: 'Prompt Lab openen',
      description: 'Beheer private taaktypepakketten',
    },
    operations: {
      label: 'Activiteit en taken openen',
      description: 'Bekijk achtergrondtaken en veilige foutmeldingen',
    },
    'settings-integrations': {
      label: 'Koppelingen openen',
      description: 'Beheer alleen-lezen forgeverbindingen',
    },
  },
}

export function commandsForWorkspaceRole(
  commands: readonly CommandPaletteItem[],
  role: AuthenticatedShellActor['workspaceRole'],
): readonly CommandPaletteItem[] {
  return role === 'viewer'
    ? commands.filter((command) => command.id !== 'compose')
    : commands
}

export function localizeAuthenticatedCommands(
  commands: readonly CommandPaletteItem[],
  locale: SupportedLocale,
): readonly CommandPaletteItem[] {
  const translations = commandCopy[locale]
  return commands.map((command) => ({
    ...command,
    ...(translations[command.id] ?? {}),
  }))
}

export function buildLoginHref(returnTo: string): string {
  return `/login?returnTo=${encodeURIComponent(returnTo)}`
}

export function buildAuthenticatedShellPresentation(
  actor: AuthenticatedShellActor,
): AuthenticatedShellPresentation {
  const locale = actor.locale ?? 'en'
  const mode = actor.mode ?? 'simple'
  const management =
    actor.workspaceRole === 'owner'
      ? [
          {
            id: 'management',
            label: locale === 'nl' ? 'Beheer' : 'Management',
            href: '/management',
          },
        ]
      : []
  return {
    navigation:
      mode === 'expert'
        ? authenticatedNavigation
            .filter(
              (item) =>
                actor.workspaceRole !== 'viewer' || item.id !== 'compose',
            )
            .map((item) => ({
              ...item,
              label:
                locale === 'nl'
                  ? (expertNavigationLabelsNl[item.id] ?? item.label)
                  : item.label,
            }))
        : [...simpleNavigationByLocale[locale], ...management],
    workspaces:
      actor.workspaces && actor.workspaces.length > 0
        ? actor.workspaces
        : [
            {
              id: actor.workspaceId,
              name: locale === 'nl' ? 'Actieve werkruimte' : 'Active workspace',
              type: actor.workspaceRole === 'owner' ? 'personal' : 'team',
            },
          ],
    activeWorkspaceId: actor.workspaceId,
    actor: {
      displayName: actor.displayName?.trim() || actor.email || 'Signed-in user',
      email: actor.email ?? 'Account email unavailable',
      initials: initials(actor.displayName?.trim() || actor.email || 'DR'),
      role: workspaceRoleLabel(actor.workspaceRole, locale),
    },
  }
}

function initials(value: string): string {
  const emailName = value.split('@')[0] ?? value
  const parts = emailName.split(/[\s._-]+/u).filter(Boolean)
  return (
    parts.length > 1
      ? `${parts[0]![0]}${parts.at(-1)![0]}`
      : emailName.slice(0, 2)
  ).toUpperCase()
}

function workspaceRoleLabel(
  role: AuthenticatedShellActor['workspaceRole'],
  locale: SupportedLocale,
) {
  if (locale === 'nl') {
    return role === 'owner'
      ? 'Eigenaar'
      : role === 'editor'
        ? 'Bewerker'
        : 'Lezer'
  }
  return role === 'owner' ? 'Owner' : role === 'editor' ? 'Editor' : 'Viewer'
}
