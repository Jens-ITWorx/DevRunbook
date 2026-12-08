import { createServer } from 'node:http'
import { describe, expect, it } from 'vitest'

import {
  NodePinnedGetTransport,
  SafeHttpClient,
  SafeHttpError,
  type HostResolver,
  type PinnedGetTransport,
  type SafeHttpRequestRecord,
  type SafeHttpResponse,
} from './safe-http-client'

class SequenceResolver implements HostResolver {
  calls: string[] = []
  constructor(
    private readonly answers: readonly (readonly {
      address: string
      family: 4 | 6
    }[])[],
  ) {}
  async resolve(hostname: string) {
    this.calls.push(hostname)
    return this.answers[this.calls.length - 1] ?? this.answers.at(-1)!
  }
}

class LedgerTransport implements PinnedGetTransport {
  calls: SafeHttpRequestRecord[] = []
  constructor(private readonly responses: readonly SafeHttpResponse[]) {}
  async get(request: SafeHttpRequestRecord) {
    this.calls.push(request)
    return this.responses[this.calls.length - 1]!
  }
}

const response = (
  status: number,
  headers: Record<string, string> = {},
): SafeHttpResponse => ({ status, headers, body: new Uint8Array() })

describe('SafeHttpClient', () => {
  it('uses the pinned address with the Node 24 all-address lookup contract', async () => {
    const server = createServer((_request, reply) => {
      reply.writeHead(200, { 'content-type': 'application/json' })
      reply.end('{"version":"fixture"}')
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    try {
      const address = server.address()
      if (!address || typeof address === 'string')
        throw new Error('Fixture server did not expose a TCP port')
      const result = await new NodePinnedGetTransport().get(
        {
          method: 'GET',
          url: `http://unresolvable.invalid:${address.port}/api/v1/version`,
          address: { address: '127.0.0.1', family: 4 },
          headers: { accept: 'application/json' },
        },
        { signal: AbortSignal.timeout(2_000), maximumBytes: 1_024 },
      )
      expect(result.status).toBe(200)
      expect(Buffer.from(result.body).toString('utf8')).toContain('fixture')
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      )
    }
  })

  it('pins a vetted address and exposes only GET to the transport ledger', async () => {
    const resolver = new SequenceResolver([[{ address: '8.8.8.8', family: 4 }]])
    const transport = new LedgerTransport([response(200)])
    const client = new SafeHttpClient({
      policy: { privateNetworkPolicy: 'deny' },
      resolver,
      transport,
    })
    await client.get(new URL('https://git.example/api/v1/version'))
    expect(transport.calls).toEqual([
      expect.objectContaining({
        method: 'GET',
        address: { address: '8.8.8.8', family: 4 },
      }),
    ])
  })

  it('re-resolves every redirect and blocks DNS rebinding before the second request', async () => {
    const resolver = new SequenceResolver([
      [{ address: '8.8.8.8', family: 4 }],
      [{ address: '127.0.0.1', family: 4 }],
    ])
    const transport = new LedgerTransport([
      response(302, { location: '/second' }),
    ])
    const client = new SafeHttpClient({
      policy: { privateNetworkPolicy: 'deny' },
      resolver,
      transport,
    })
    await expect(
      client.get(new URL('https://git.example/first')),
    ).rejects.toThrow('blocked loopback')
    expect(resolver.calls).toEqual(['git.example', 'git.example'])
    expect(transport.calls).toHaveLength(1)
  })

  it('strips authorization across origins and retains it on same-origin redirects', async () => {
    const resolver = new SequenceResolver(
      Array.from(
        { length: 3 },
        () => [{ address: '8.8.8.8', family: 4 }] as const,
      ),
    )
    const transport = new LedgerTransport([
      response(302, { location: '/same' }),
      response(302, { location: 'https://other.example/final' }),
      response(200),
    ])
    const client = new SafeHttpClient({
      policy: { privateNetworkPolicy: 'deny' },
      resolver,
      transport,
    })
    await client.get(new URL('https://git.example/start'), {
      authorization: 'token never-log-me',
    })
    expect(transport.calls[1]!.headers.authorization).toBe('token never-log-me')
    expect(transport.calls[2]!.headers.authorization).toBeUndefined()
  })

  it('blocks HTTPS downgrade and enforces the redirect limit', async () => {
    const resolver = new SequenceResolver([[{ address: '8.8.8.8', family: 4 }]])
    const downgrade = new LedgerTransport([
      response(302, { location: 'http://git.example/unsafe' }),
    ])
    await expect(
      new SafeHttpClient({
        policy: { privateNetworkPolicy: 'deny' },
        resolver,
        transport: downgrade,
      }).get(new URL('https://git.example/start')),
    ).rejects.toThrow('cannot downgrade')

    const looping = new LedgerTransport([response(302, { location: '/again' })])
    await expect(
      new SafeHttpClient({
        policy: { privateNetworkPolicy: 'deny', maxRedirects: 0 },
        resolver,
        transport: looping,
      }).get(new URL('https://git.example/start')),
    ).rejects.toThrow('redirect limit')
  })

  it('maps timeout and response-size transport failures to safe errors', async () => {
    const resolver = new SequenceResolver([[{ address: '8.8.8.8', family: 4 }]])
    const timeoutTransport: PinnedGetTransport = {
      get: (_request, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener(
            'abort',
            () => reject(new Error('raw timeout detail')),
            { once: true },
          )
        }),
    }
    await expect(
      new SafeHttpClient({
        policy: { privateNetworkPolicy: 'deny', requestTimeoutMs: 5 },
        resolver,
        transport: timeoutTransport,
      }).get(new URL('https://git.example/slow')),
    ).rejects.toMatchObject({
      code: 'REMOTE_UNAVAILABLE',
      message: 'Gitea request timed out',
    })

    const oversized: PinnedGetTransport = {
      get: async () => {
        throw new SafeHttpError('CONTENT_TOO_LARGE', 'bounded')
      },
    }
    await expect(
      new SafeHttpClient({
        policy: { privateNetworkPolicy: 'deny' },
        resolver,
        transport: oversized,
      }).get(new URL('https://git.example/large')),
    ).rejects.toMatchObject({ code: 'CONTENT_TOO_LARGE' })
  })
})
