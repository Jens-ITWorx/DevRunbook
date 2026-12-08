import type { SupportedLocale } from '../presentation/presentation-model'

const nlTasks: Readonly<Record<string, readonly [string, string]>> = {
  'root-cause-bugfix': [
    'Een fout oplossen',
    'Vind de oorzaak, herstel de fout en controleer de oplossing.',
  ],
  'feature-from-spec': [
    'Een functie bouwen',
    'Zet een idee of beschrijving om in een gecontroleerde wijziging.',
  ],
  'frontend-ux-audit': [
    'Gebruiksgemak verbeteren',
    'Beoordeel de interface en stel praktische verbeteringen voor.',
  ],
  'repository-cleanup': [
    'Het project opruimen',
    'Verwijder rommel en ongebruikte code zonder gedrag te wijzigen.',
  ],
  'security-hygiene-audit': [
    'Beveiliging controleren',
    'Onderzoek gangbare risico’s en stel veilige herstellingen voor.',
  ],
  'production-readiness-audit': [
    'Klaar voor productie controleren',
    'Controleer of het project veilig kan worden uitgerold.',
  ],
  'repository-inventory': [
    'Het project uitleggen',
    'Breng de onderdelen en hun samenhang in kaart.',
  ],
  'onboarding-documentation': [
    'Documentatie verbeteren',
    'Maak praktische uitleg voor nieuwe gebruikers of herstel die.',
  ],
}

export const quickStartCopy = {
  en: {
    eyebrow: 'Start here',
    title: 'What do you want to do?',
    intro:
      'Pick a project and a task. DevRunbook adds the known project details and asks only for what is missing.',
    advanced: 'Browse advanced tasks',
    chooseProject: 'Choose a project',
    projectHelp: 'Project details are filled in automatically.',
    searchProjects: 'Search projects',
    manual: 'Manual project profile',
    synced: 'Synced from Gitea',
    showRecent: 'Show recent projects',
    allProjects: 'All projects',
    connectTitle: 'Connect Gitea once',
    connectHelp:
      'After that, your projects and their technical details appear here automatically.',
    connect: 'Connect Gitea',
    readOnlyEmptyTitle: 'No projects are available yet',
    readOnlyEmptyHelp:
      'An editor or owner must add a project before you can use it in a task.',
    viewProjects: 'View projects',
    chooseTask: 'Choose what should happen',
    taskHelp: 'No prompt writing or AI terminology required.',
    searchTasks: 'Search tasks',
    taskPlaceholder: 'For example: fix a bug or build a function',
    describe: 'Describe your task',
    secretWarning:
      'Use ordinary language. Do not include passwords, tokens or other secrets.',
    statementPlaceholder:
      'For example: Saving a project shows an error after refresh. Find the cause and repair it.',
    chooseBoth: 'Choose a project and task, then describe what you need.',
    ready:
      'Ready. Your task, safe defaults and project context will be filled in.',
    continue: 'Continue',
    preparing: 'Preparing…',
    startFailed: 'Could not start this task. Please try again.',
    favoriteFailed: 'Could not save this favorite. Please try again.',
    staleContext: (capturedAt: string | null) =>
      capturedAt
        ? `Project context may be outdated (last checked ${capturedAt}). Refresh it under Projects when current repository details matter.`
        : 'Project context has not been collected yet. Refresh it under Projects when current repository details matter.',
    addFavorite: 'Add',
    removeFavorite: 'Remove',
    favorites: 'favorites',
    from: 'from',
    to: 'to',
  },
  nl: {
    eyebrow: 'Begin hier',
    title: 'Wat wil je doen?',
    intro:
      'Kies een project en een taak. DevRunbook vult bekende projectgegevens in en vraagt alleen wat nog ontbreekt.',
    advanced: 'Geavanceerde taken bekijken',
    chooseProject: 'Kies een project',
    projectHelp: 'Projectgegevens worden automatisch ingevuld.',
    searchProjects: 'Projecten zoeken',
    manual: 'Handmatig projectprofiel',
    synced: 'Gesynchroniseerd met Gitea',
    showRecent: 'Recente projecten tonen',
    allProjects: 'Alle projecten',
    connectTitle: 'Verbind Gitea één keer',
    connectHelp:
      'Daarna verschijnen je projecten en technische gegevens hier automatisch.',
    connect: 'Gitea verbinden',
    readOnlyEmptyTitle: 'Nog geen projecten beschikbaar',
    readOnlyEmptyHelp:
      'Een bewerker of eigenaar moet eerst een project toevoegen voordat je het in een taak kunt gebruiken.',
    viewProjects: 'Projecten bekijken',
    chooseTask: 'Kies wat er moet gebeuren',
    taskHelp: 'Je hoeft geen prompts of AI-termen te kennen.',
    searchTasks: 'Taken zoeken',
    taskPlaceholder: 'Bijvoorbeeld: een fout oplossen of een functie bouwen',
    describe: 'Beschrijf je taak',
    secretWarning:
      'Gebruik gewone taal. Voeg geen wachtwoorden, tokens of andere geheimen toe.',
    statementPlaceholder:
      'Bijvoorbeeld: Na vernieuwen geeft het opslaan van een project een fout. Zoek de oorzaak en herstel ze.',
    chooseBoth:
      'Kies een project en taak en beschrijf daarna wat je nodig hebt.',
    ready:
      'Klaar. Je taak, veilige standaardinstellingen en projectcontext worden ingevuld.',
    continue: 'Verder',
    preparing: 'Voorbereiden…',
    startFailed: 'Deze taak kon niet worden gestart. Probeer opnieuw.',
    favoriteFailed:
      'Deze favoriet kon niet worden opgeslagen. Probeer opnieuw.',
    staleContext: (capturedAt: string | null) =>
      capturedAt
        ? `De projectcontext kan verouderd zijn (laatst gecontroleerd op ${capturedAt}). Vernieuw ze bij Projecten als actuele projectdetails belangrijk zijn.`
        : 'De projectcontext is nog niet verzameld. Vernieuw ze bij Projecten als actuele projectdetails belangrijk zijn.',
    addFavorite: 'Voeg',
    removeFavorite: 'Verwijder',
    favorites: 'favorieten',
    from: 'uit',
    to: 'toe aan',
  },
} as const

export function localizedTask(
  locale: SupportedLocale,
  task: {
    readonly slug: string
    readonly title: string
    readonly description: string
  },
) {
  const translated = locale === 'nl' ? nlTasks[task.slug] : undefined
  return translated
    ? { title: translated[0], description: translated[1] }
    : task
}

export function matchesLocalizedTask(
  locale: SupportedLocale,
  task: {
    readonly slug: string
    readonly title: string
    readonly description: string
    readonly keywords: readonly string[]
  },
  query: string,
): boolean {
  const normalized = query.trim().toLocaleLowerCase(locale)
  if (!normalized) return true
  const presentation = localizedTask(locale, task)
  return [presentation.title, presentation.description, ...task.keywords].some(
    (value) => value.toLocaleLowerCase(locale).includes(normalized),
  )
}
