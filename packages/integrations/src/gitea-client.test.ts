import { describe, expect, it } from 'vitest'

import { GiteaAdapter, GiteaClient, GiteaRequestError } from './gitea-client'
import type { SafeHttpClient, SafeHttpResponse } from './safe-http-client'

const repository = {
  id: 42,
  owner: { login: 'acme' },
  name: 'widget',
  full_name: 'acme/widget',
  default_branch: 'main',
  archived: false,
  private: true,
  html_url: 'https://git.example/acme/widget',
}

function json(
  status: number,
  value: unknown,
  headers: Record<string, string> = {},
): SafeHttpResponse {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
    body: Buffer.from(JSON.stringify(value)),
  }
}

class ScriptedHttp implements Pick<SafeHttpClient, 'get'> {
  readonly urls: string[] = []
  readonly headers: Readonly<Record<string, string>>[] = []

  constructor(
    private readonly responder: (
      url: URL,
      call: number,
    ) => SafeHttpResponse | Promise<SafeHttpResponse>,
  ) {}

  async get(url: URL, headers: Readonly<Record<string, string>> = {}) {
    this.urls.push(url.toString())
    this.headers.push(headers)
    return this.responder(url, this.urls.length)
  }
}

function client(http: Pick<SafeHttpClient, 'get'>, token = 'secret-token') {
  return new GiteaClient({
    baseUrl: 'https://git.example/gitea/',
    token,
    networkPolicy: { privateNetworkPolicy: 'deny' },
    http,
    pageSize: 2,
  })
}

describe('GiteaClient', () => {
  it('uses normalized literal GET endpoints and paginates with an opaque local cursor', async () => {
    const http = new ScriptedHttp((url) => {
      if (url.pathname.endsWith('/version'))
        return json(200, { version: '1.25.4' })
      if (url.pathname.endsWith('/user'))
        return json(200, { id: 7, login: 'reader' })
      return json(
        200,
        {
          data: [
            repository,
            {
              ...repository,
              id: 43,
              name: 'widget-2',
              full_name: 'acme/widget-2',
            },
          ],
        },
        { 'x-total-count': '3' },
      )
    })
    const target = client(http)
    expect(await target.getVersion()).toBe('1.25.4')
    const user = await target.getCurrentUser()
    const first = await target.listRepositories(user.id, null, 'wid get')
    expect(first.items[0]).toMatchObject({
      id: '42',
      owner: 'acme',
      name: 'widget',
      private: true,
    })
    expect(first.nextCursor).toBeTruthy()
    await target.listRepositories(user.id, first.nextCursor, 'wid get')

    expect(http.urls[0]).toBe('https://git.example/gitea/api/v1/version')
    const search = new URL(http.urls[2]!)
    expect(search.pathname).toBe('/gitea/api/v1/repos/search')
    expect(Object.fromEntries(search.searchParams)).toMatchObject({
      uid: '7',
      private: 'true',
      exclusive: 'false',
      sort: 'alpha',
      order: 'asc',
      page: '1',
      limit: '2',
      q: 'wid get',
    })
    expect(new URL(http.urls[3]!).searchParams.get('page')).toBe('2')
    expect(http.headers[0]!.authorization).toBe('token secret-token')
    expect(http.headers[1]!.authorization).toBe('token secret-token')
    expect(JSON.stringify(target)).not.toContain('secret-token')
  })

  it('rejects cursor substitution and unsafe file paths before transport', async () => {
    const http = new ScriptedHttp(() => json(200, { data: [] }))
    const target = client(http)
    const cursor = Buffer.from(
      JSON.stringify({ page: 2, query: 'one' }),
    ).toString('base64url')
    await expect(target.listRepositories('7', cursor, 'two')).rejects.toThrow(
      'cursor is invalid',
    )
    await expect(
      target.getFile({ owner: 'acme', name: 'widget' }, 'main', '../.env', 10),
    ).rejects.toThrow('file path is invalid')
    expect(http.urls).toHaveLength(0)
  })

  it('decodes bounded file content and rejects size inconsistencies', async () => {
    const http = new ScriptedHttp((_url, call) =>
      call === 1
        ? json(200, {
            path: 'README.md',
            sha: 'abc',
            size: 5,
            encoding: 'base64',
            content: 'aGVsbG8=',
          })
        : json(200, {
            path: 'README.md',
            sha: 'abc',
            size: 2,
            encoding: 'base64',
            content: 'aGVsbG8=',
          }),
    )
    const target = client(http)
    const file = await target.getFile(
      { owner: 'acme', name: 'widget' },
      'deadbeef',
      'README.md',
      5,
    )
    expect(Buffer.from(file.bytes).toString()).toBe('hello')
    await expect(
      target.getFile(
        { owner: 'acme', name: 'widget' },
        'deadbeef',
        'README.md',
        5,
      ),
    ).rejects.toMatchObject({ code: 'RESPONSE_INVALID' })
    expect(http.urls[0]).toContain('/contents/README.md?ref=deadbeef')
  })

  it('treats Gitea null tree pages after the first page as pagination exhaustion', async () => {
    const http = new ScriptedHttp(() =>
      json(200, { sha: 'deadbeef', tree: null, truncated: false }),
    )
    await expect(
      client(http).listTree({ owner: 'acme', name: 'widget' }, 'main', 2),
    ).resolves.toEqual([])
    await expect(
      client(http).listTree({ owner: 'acme', name: 'widget' }, 'main', 1),
    ).rejects.toMatchObject({ code: 'RESPONSE_INVALID' })
  })

  it.each([
    [401, 'AUTH_INVALID'],
    [403, 'PERMISSION_MISSING'],
    [404, 'CAPABILITY_UNSUPPORTED'],
    [429, 'RATE_LIMITED'],
    [503, 'REMOTE_UNAVAILABLE'],
  ] as const)(
    'maps status %s to %s without upstream body disclosure',
    async (status, code) => {
      const http = new ScriptedHttp(() =>
        json(status, { message: 'token secret-token internal stack' }),
      )
      const error = await client(http)
        .getCurrentUser()
        .catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(GiteaRequestError)
      expect(error).toMatchObject({ code, status })
      expect((error as Error).message).not.toContain('secret-token')
    },
  )
})

describe('GiteaAdapter capability degradation', () => {
  it('records optional failures independently while retaining supported capabilities', async () => {
    const http = new ScriptedHttp((url) => {
      const path = url.pathname
      if (path.endsWith('/version')) return json(200, { version: '1.25.4' })
      if (path.endsWith('/user')) return json(200, { id: 7, login: 'reader' })
      if (path.endsWith('/repos/search'))
        return json(200, { data: [repository] })
      if (path.endsWith('/branch_protections')) return json(404, {})
      if (path.endsWith('/actions/workflows')) return json(403, {})
      if (path.includes('/releases')) return json(429, {})
      if (path.endsWith('/branches'))
        return json(200, [
          { name: 'main', commit: { id: 'abc' }, protected: true },
        ])
      if (path.endsWith('/tags')) return json(200, [{ name: 'v1.0.0' }])
      if (path.endsWith('/topics')) return json(200, { topics: ['typescript'] })
      if (path.endsWith('/languages')) return json(200, { TypeScript: 10 })
      return json(200, repository)
    })
    const adapter = new GiteaAdapter(
      client(http),
      () => new Date('2026-07-27T12:00:00Z'),
    )
    const connection = await adapter.testConnection()
    expect(connection).toMatchObject({
      serverVersion: '1.25.4',
      identity: { id: '7', login: 'reader' },
    })
    const capabilities = await adapter.getCapabilities({
      owner: 'acme',
      name: 'widget',
    })
    expect(capabilities['repository-metadata'].status).toBe('supported')
    expect(capabilities['branch-protection']).toMatchObject({
      status: 'unsupported',
      errorCode: 'CAPABILITY_UNSUPPORTED',
    })
    expect(capabilities.workflows).toMatchObject({
      status: 'forbidden',
      errorCode: 'PERMISSION_MISSING',
    })
    expect(capabilities.releases).toMatchObject({
      status: 'temporarily-unavailable',
      errorCode: 'RATE_LIMITED',
    })
    expect(capabilities.contents.status).toBe('supported')
    expect(
      http.urls.every((value) =>
        new URL(value).pathname.startsWith('/gitea/api/v1/'),
      ),
    ).toBe(true)
  })
})
