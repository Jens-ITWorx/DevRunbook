import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

const root = path.resolve(import.meta.dirname, '..')

async function source(relativePath: string) {
  return readFile(path.join(root, relativePath), 'utf8')
}

describe('authenticated localization contract', () => {
  it('passes one locale through every shared shell control', async () => {
    const [layout, shell, workspace, actor, theme, palette] = await Promise.all(
      [
        source('../app/_authenticated/authenticated-app-layout.tsx'),
        source('shell/app-shell.tsx'),
        source('shell/workspace-switcher.tsx'),
        source('shell/actor-menu.tsx'),
        source('theme/theme-control.tsx'),
        source('command-palette/command-palette.tsx'),
      ],
    )

    expect(layout).toContain('locale={locale}')
    expect(layout).toContain('commands = authenticatedCommands')
    expect(shell).toContain(
      "label={nl ? 'Hoofdnavigatie' : 'Primary navigation'}",
    )
    expect(shell).toContain("'Naar hoofdinhoud'")
    expect(shell).toContain(
      '<CommandPalette commands={commands} locale={locale} />',
    )
    expect(shell).toContain(
      '<ThemeControl initialPreference={initialTheme} locale={locale} />',
    )
    expect(workspace).toContain("'Actieve werkruimte'")
    expect(actor).toContain("'Wachtwoord en sessies'")
    expect(actor).toContain("'Afmelden'")
    expect(actor).toContain("'content-type': 'application/json'")
    expect(actor).toContain("body: '{}'")
    expect(theme).toContain("'Systeemthema gebruiken'")
    expect(palette).toContain("'Zoek een pagina of taaktype'")
    expect(palette).toContain(
      "'Geen resultaat. Probeer een paginanaam of taaktype.'",
    )
  })

  it('localizes expert project and integration authoring without changing contract values', async () => {
    const [editor, connection, list, discovery] = await Promise.all([
      source('repositories/repository-profile-editor.tsx'),
      source('integrations/gitea-connection-form.tsx'),
      source('integrations/integration-list.tsx'),
      source('integrations/repository-discovery.tsx'),
    ])

    expect(editor).toContain("'Projectcontext'")
    expect(editor).toContain("'Veiligheidsgrenzen'")
    expect(editor).toContain('value={value}')
    expect(connection).toContain("'Gitea verbinden'")
    expect(connection).toContain("'Toegangstoken'")
    expect(list).toContain("'Koppelingen'")
    expect(discovery).toContain("'Toegankelijke projecten'")
  })

  it('keeps role and recovery explanations visible on primary account flows', async () => {
    const [account, security, sessions, newProject, management] =
      await Promise.all([
        source('../app/account/page.tsx'),
        source('../app/account/security/page.tsx'),
        source('../app/account/security/session-manager.tsx'),
        source('../app/repositories/new/page.tsx'),
        source('../app/management/page.tsx'),
      ])

    expect(account).toContain("'Rol in deze werkruimte'")
    expect(security).toContain("'Wachtwoord veilig herstellen'")
    expect(sessions).toContain(
      "'Sessies konden niet worden geladen. Probeer opnieuw.'",
    )
    expect(newProject).toContain(
      "'Je kunt projecten bekijken, maar niet toevoegen.'",
    )
    expect(management).toContain("'Je hebt geen toegang tot werkruimtebeheer.'")
    expect(management).toContain('href="/start"')
  })
})
