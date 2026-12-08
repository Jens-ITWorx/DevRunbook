import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

function source(file: string): string {
  return readFileSync(new URL(file, import.meta.url), 'utf8')
}

const badge = source('./integration-status-badge.tsx')
const form = source('./gitea-connection-form.tsx')
const detail = source('./gitea-connection-detail.tsx')
const list = source('./integration-list.tsx')
const discovery = source('./repository-discovery.tsx')
const css = source('./integration-presentation.module.css')
const pageDependencies = source(
  '../../app/settings/integration-page-dependencies.ts',
)
const listPage = source('../../app/settings/integrations/page.tsx')
const newPage = source('../../app/settings/integrations/gitea/new/page.tsx')
const detailPage = source(
  '../../app/settings/integrations/gitea/[integrationId]/page.tsx',
)

describe('Milestone 6 integration presentation contract', () => {
  it('renders every governed health state as visible text', () => {
    for (const label of [
      'Healthy',
      'Degraded',
      'Authentication failed',
      'Permission limited',
      'Remote unavailable',
      'Disabled',
    ]) {
      expect(badge).toContain(label)
    }
  })

  it('keeps the token write-only and blocks unavailable mutations', () => {
    expect(form).toContain('type="password"')
    expect(form).toContain('autoComplete="new-password"')
    expect(form).toContain('Write-only')
    expect(form).not.toMatch(/name="token"[\s\S]{0,100}value=/u)
    expect(form).toContain('disabled={!enabled}')
    expect(form).toContain('submissionAction === null')
    expect(form).toContain('New connections are temporarily disabled')
    expect(form).toContain('Read-only workspace role')
  })

  it('makes degraded states and retained snapshots explicit', () => {
    for (const expected of [
      'Retained local snapshots remain usable',
      'Last verified snapshot retained',
      'write endpoints are available.',
      'Capabilities degrade individually',
      'Complete credentials are never returned',
    ]) {
      expect(detail).toContain(expected)
    }
    expect(list).toContain('Integration service degraded')
    expect(list).toContain('retained repository snapshots remain')
    expect(pageDependencies).toContain('listImportedRepositories')
    expect(pageDependencies).toContain('importedByExternalId')
    expect(pageDependencies).toContain("discovery.status !== 'ready'")
  })

  it('uses semantic controls and preserves viewer read-only behavior', () => {
    expect(discovery).toContain('<fieldset')
    expect(discovery).toContain('type="radio"')
    expect(discovery).toContain(
      "disabled={!canImport || status.kind === 'pending'}",
    )
    expect(discovery).toContain('Viewer access cannot import repositories')
    expect(discovery).toContain('Next repository page')
    expect(discovery).toContain("'use client'")
    expect(discovery).toContain("'content-type': 'application/json'")
    expect(discovery).toContain('JSON.stringify({ externalId })')
    expect(discovery).toContain('router.refresh()')
    expect(discovery).toContain("status.kind === 'pending'")
    expect(discovery).toContain('role="alert"')
    expect(list).toContain('canWrite ?')
  })

  it('is responsive, reduced-motion aware and never injects raw HTML', () => {
    expect(css).toContain('@media (max-width: 52rem)')
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    expect(css).toContain('minmax(min(19rem, 100%), 1fr)')
    expect(`${form}\n${detail}\n${list}\n${discovery}`).not.toContain(
      'dangerouslySetInnerHTML',
    )
  })

  it('keeps authenticated pages wired through authorized services without demo fallbacks', () => {
    expect(pageDependencies).toContain(
      'export interface IntegrationPageDependencies',
    )
    expect(pageDependencies).toContain('getGiteaIntegrationServer')
    expect(pageDependencies).toContain("create: '/api/v1/integrations/gitea'")
    expect(pageDependencies).not.toContain('demo')
    expect(listPage).toContain('resolveAuthenticatedPageContext')
    expect(listPage).toContain('renderIntegrationListPage')
    expect(listPage).toContain('degradedMessage=')
    expect(newPage).toContain("actor.workspaceRole !== 'viewer'")
    expect(detailPage).toContain('renderGiteaDetailPage')
    expect(detailPage).toContain('encodeURIComponent(integrationId)')
    expect(detailPage).toContain('IntegrationUnavailable')
  })
})
