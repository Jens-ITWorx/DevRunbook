import { describe, expect, it } from 'vitest'

import {
  authenticatedCommands,
  authenticatedNavigation,
  buildAuthenticatedShellPresentation,
  buildLoginHref,
  commandsForWorkspaceRole,
  localizeAuthenticatedCommands,
} from './authenticated-app-presentation'

describe('authenticated app shell presentation', () => {
  it('keeps the established navigation contract in one shared definition', () => {
    expect(authenticatedNavigation).toEqual([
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
    ])
  })

  it('defaults to plain navigation and gates management by role', () => {
    expect(
      buildAuthenticatedShellPresentation({
        workspaceId: 'workspace-1',
        workspaceRole: 'owner',
        locale: 'nl',
        mode: 'simple',
      }).navigation.map(({ label, href }) => ({ label, href })),
    ).toEqual([
      { label: 'Nieuwe taak', href: '/start' },
      { label: 'Taken', href: '/runs' },
      { label: 'Projecten', href: '/repositories' },
      { label: 'Taakbibliotheek', href: '/library' },
      { label: 'Instellingen', href: '/settings/integrations' },
      { label: 'Beheer', href: '/management' },
    ])
    expect(
      buildAuthenticatedShellPresentation({
        workspaceId: 'workspace-2',
        workspaceRole: 'viewer',
        mode: 'simple',
      }).navigation.some(({ id }) => id === 'management'),
    ).toBe(false)
    expect(
      buildAuthenticatedShellPresentation({
        workspaceId: 'workspace-2',
        workspaceRole: 'viewer',
        mode: 'expert',
      }).navigation,
    ).toEqual(authenticatedNavigation.filter(({ id }) => id !== 'compose'))
    expect(
      buildAuthenticatedShellPresentation({
        workspaceId: 'workspace-2',
        workspaceRole: 'viewer',
        locale: 'nl',
        mode: 'expert',
      }).navigation.map(({ label }) => label),
    ).toEqual([
      'Start',
      'Taakbibliotheek',
      'Verzamelingen',
      'Projecten',
      'Prompt Lab',
      'Activiteit en taken',
      'Instellingen',
    ])
  })

  it('presents every authorized workspace without replacing its identity', () => {
    const workspaces = [
      { id: 'workspace-1', name: 'Persoonlijk', type: 'personal' as const },
      { id: 'workspace-2', name: 'Team', type: 'team' as const },
    ]
    expect(
      buildAuthenticatedShellPresentation({
        workspaceId: 'workspace-2',
        workspaceRole: 'editor',
        workspaces,
      }).workspaces,
    ).toEqual(workspaces)
  })

  it('offers the common authenticated destinations in the command palette', () => {
    expect(authenticatedCommands.map(({ id, href }) => ({ id, href }))).toEqual(
      [
        { id: 'home', href: '/start' },
        { id: 'library', href: '/library' },
        { id: 'repositories', href: '/repositories' },
        { id: 'collections', href: '/collections' },
        { id: 'compose', href: '/composer/new' },
        { id: 'prompt-lab', href: '/prompt-lab' },
        { id: 'operations', href: '/operations' },
        { id: 'settings-integrations', href: '/settings/integrations' },
      ],
    )
  })

  it('removes write-only composition commands for viewers', () => {
    expect(
      commandsForWorkspaceRole(authenticatedCommands, 'viewer').map(
        ({ id }) => id,
      ),
    ).not.toContain('compose')
    expect(
      commandsForWorkspaceRole(authenticatedCommands, 'editor').map(
        ({ id }) => id,
      ),
    ).toContain('compose')
  })

  it('localizes common command destinations without changing their targets', () => {
    const localized = localizeAuthenticatedCommands(authenticatedCommands, 'nl')
    expect(localized.find(({ id }) => id === 'home')).toMatchObject({
      label: 'Nieuwe taak',
      href: '/start',
    })
    expect(localized.find(({ id }) => id === 'library')).toMatchObject({
      label: 'Taakbibliotheek openen',
      href: '/library',
    })
  })

  it('preserves the current workspace and actor presentation', () => {
    expect(
      buildAuthenticatedShellPresentation({
        workspaceId: 'workspace-1',
        workspaceRole: 'owner',
        displayName: 'Jens Example',
        email: 'jens@example.test',
      }),
    ).toMatchObject({
      activeWorkspaceId: 'workspace-1',
      workspaces: [
        {
          id: 'workspace-1',
          name: 'Active workspace',
          type: 'personal',
        },
      ],
      actor: {
        displayName: 'Jens Example',
        email: 'jens@example.test',
        initials: 'JE',
        role: 'Owner',
      },
    })
    expect(
      buildAuthenticatedShellPresentation({
        workspaceId: 'workspace-2',
        workspaceRole: 'editor',
      }).workspaces[0]?.type,
    ).toBe('team')
  })

  it('preserves route-specific local login return targets', () => {
    expect(buildLoginHref('/library')).toBe('/login?returnTo=%2Flibrary')
    expect(buildLoginHref('/composer/new')).toBe(
      '/login?returnTo=%2Fcomposer%2Fnew',
    )
    expect(buildLoginHref('/repositories/repository-1')).toBe(
      '/login?returnTo=%2Frepositories%2Frepository-1',
    )
  })
})
