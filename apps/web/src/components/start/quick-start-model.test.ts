import { describe, expect, it } from 'vitest'

import {
  matchesQuickTask,
  quickTaskDefinitions,
  quickTaskInputDefaults,
  rankQuickProjects,
} from './quick-start-model'

describe('quick start task matching', () => {
  it('keeps the primary journey bounded to plain-language task choices', () => {
    expect(quickTaskDefinitions).toHaveLength(8)
    expect(new Set(quickTaskDefinitions.map((task) => task.slug)).size).toBe(8)
  })

  it('matches friendly language without requiring playbook terminology', () => {
    const feature = quickTaskDefinitions.find(
      (task) => task.slug === 'feature-from-spec',
    )!
    expect(matchesQuickTask(feature, 'function')).toBe(true)
    expect(matchesQuickTask(feature, 'security')).toBe(false)
    expect(matchesQuickTask(feature, '')).toBe(true)
  })

  it('supplies a governed usability default without changing other tasks', () => {
    expect(quickTaskInputDefaults('frontend-ux-audit')).toEqual({
      targetFlows: [
        'The platform’s primary user journeys, including start, task creation and recovery states',
      ],
    })
    expect(quickTaskInputDefaults('root-cause-bugfix')).toEqual({})
  })

  it('normalizes one ordinary-language task into existing governed inputs', () => {
    expect(
      quickTaskInputDefaults(
        'root-cause-bugfix',
        'Saving a project shows an error after refresh.',
      ),
    ).toEqual({
      problemStatement: 'Saving a project shows an error after refresh.',
    })
    expect(
      quickTaskInputDefaults(
        'feature-from-spec',
        'Let owners archive an inactive project.',
      ),
    ).toEqual({
      functionalRequirements: 'Let owners archive an inactive project.',
      acceptanceCriteria: [
        'The requested behavior is implemented and verified: Let owners archive an inactive project.',
      ],
    })
    expect(
      quickTaskInputDefaults(
        'frontend-ux-audit',
        'Review sign-in and password recovery.',
      ),
    ).toEqual({ targetFlows: ['Review sign-in and password recovery.'] })
    expect(
      quickTaskInputDefaults(
        'repository-inventory',
        'Explain the web application and worker boundary.',
      ),
    ).toEqual({
      targetScope: 'Explain the web application and worker boundary.',
    })
  })

  it('keeps 500-project search and favorite/activity ordering deterministic', () => {
    const projects = Array.from({ length: 500 }, (_, index) => ({
      id: `project-${index}`,
      name: `Project ${String(index).padStart(3, '0')}`,
      updatedAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
    }))
    const ranked = rankQuickProjects(projects, 'Project 49', ['project-490'])
    expect(ranked).toHaveLength(10)
    expect(ranked[0]?.id).toBe('project-490')
    expect(ranked.at(-1)?.id).toBe('project-491')
    const recent = rankQuickProjects(
      projects.slice(0, 5),
      '',
      [],
      ['project-2', 'project-1'],
    )
    expect(recent.slice(0, 2).map((project) => project.id)).toEqual([
      'project-2',
      'project-1',
    ])
  })

  it.each([0, 5, 31])(
    'keeps deterministic initial ordering for %i repositories',
    (count) => {
      const projects = Array.from({ length: count }, (_, index) => ({
        id: `project-${index}`,
        name: `Project ${index}`,
        updatedAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
      }))
      const ranked = rankQuickProjects(projects, '', [], [])
      expect(ranked).toHaveLength(count)
      expect(ranked.map((project) => project.id)).toEqual(
        [...projects].reverse().map((project) => project.id),
      )
    },
  )
})
