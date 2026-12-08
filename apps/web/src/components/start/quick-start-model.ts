export const quickTaskDefinitions = [
  {
    slug: 'root-cause-bugfix',
    title: 'Fix a bug',
    description: 'Find the cause, repair it and verify the fix.',
    keywords: ['bug', 'error', 'broken', 'crash', 'fix'],
  },
  {
    slug: 'feature-from-spec',
    title: 'Build a feature',
    description: 'Turn a feature idea or specification into a verified change.',
    keywords: ['feature', 'function', 'build', 'add', 'implement'],
  },
  {
    slug: 'frontend-ux-audit',
    title: 'Improve usability',
    description: 'Review the interface and produce practical UX improvements.',
    keywords: ['ui', 'ux', 'design', 'usability', 'frontend'],
  },
  {
    slug: 'repository-cleanup',
    title: 'Clean up the project',
    description: 'Remove clutter and dead code without changing behaviour.',
    keywords: ['cleanup', 'dead code', 'tidy', 'refactor'],
  },
  {
    slug: 'security-hygiene-audit',
    title: 'Check security',
    description: 'Inspect common security risks and propose safe repairs.',
    keywords: ['security', 'secret', 'risk', 'audit'],
  },
  {
    slug: 'production-readiness-audit',
    title: 'Check release readiness',
    description: 'Verify whether the project is ready to deploy safely.',
    keywords: ['release', 'production', 'deploy', 'ready'],
  },
  {
    slug: 'repository-inventory',
    title: 'Explain the project',
    description:
      'Map what the project contains and how its parts fit together.',
    keywords: ['explain', 'understand', 'inventory', 'map'],
  },
  {
    slug: 'onboarding-documentation',
    title: 'Improve documentation',
    description: 'Create or repair practical onboarding guidance.',
    keywords: ['documentation', 'docs', 'readme', 'onboarding', 'guide'],
  },
] as const

export function matchesQuickTask(
  task: (typeof quickTaskDefinitions)[number],
  query: string,
): boolean {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return true
  return [task.title, task.description, ...task.keywords].some((value) =>
    value.toLowerCase().includes(normalized),
  )
}

export function quickTaskInputDefaults(
  slug: string,
  taskStatement = '',
): Readonly<Record<string, string | readonly string[]>> {
  const task = taskStatement.trim()
  if (slug === 'root-cause-bugfix' && task) {
    return { problemStatement: task }
  }
  if (slug === 'feature-from-spec' && task) {
    return {
      functionalRequirements: task,
      acceptanceCriteria: [
        `The requested behavior is implemented and verified: ${task}`,
      ],
    }
  }
  if (slug === 'frontend-ux-audit') {
    return {
      targetFlows: task
        ? [task]
        : [
            'The platform’s primary user journeys, including start, task creation and recovery states',
          ],
    }
  }
  if (slug === 'repository-inventory' && task) {
    return { targetScope: task }
  }
  return {}
}

export interface QuickProjectCandidate {
  readonly id: string
  readonly name: string
  readonly updatedAt: string
}

export function rankQuickProjects<T extends QuickProjectCandidate>(
  projects: readonly T[],
  query: string,
  favoriteIds: readonly string[],
  recentIds: readonly string[] = [],
): readonly T[] {
  const normalized = query.trim().toLocaleLowerCase()
  return [...projects]
    .filter(
      (project) =>
        !normalized || project.name.toLocaleLowerCase().includes(normalized),
    )
    .sort((left, right) => {
      const favoriteDifference =
        Number(favoriteIds.includes(right.id)) -
        Number(favoriteIds.includes(left.id))
      if (favoriteDifference !== 0) return favoriteDifference
      const leftRecent = recentIds.indexOf(left.id)
      const rightRecent = recentIds.indexOf(right.id)
      if (leftRecent !== rightRecent) {
        if (leftRecent < 0) return 1
        if (rightRecent < 0) return -1
        return leftRecent - rightRecent
      }
      const activityDifference =
        Date.parse(right.updatedAt) - Date.parse(left.updatedAt)
      return activityDifference || left.name.localeCompare(right.name)
    })
}
