import { lookup } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'

import {
  assertResolvedAddressesAllowed,
  type GiteaNetworkPolicy,
  NetworkPolicyError,
  type ResolvedAddress,
} from './network-policy'

export interface SafeHttpResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: Uint8Array
}

export interface SafeHttpRequestRecord {
  readonly method: 'GET'
  readonly url: string
  readonly address: ResolvedAddress
  readonly headers: Readonly<Record<string, string>>
}

export interface HostResolver {
  resolve(hostname: string): Promise<readonly ResolvedAddress[]>
}

export interface PinnedGetTransport {
  get(
    request: SafeHttpRequestRecord,
    options: {
      readonly signal: AbortSignal
      readonly maximumBytes: number
    },
  ): Promise<SafeHttpResponse>
}

export class SafeHttpError extends Error {
  constructor(
    readonly code:
      | 'CONTENT_TOO_LARGE'
      | 'REMOTE_UNAVAILABLE'
      | 'TLS_ERROR'
      | 'RESPONSE_INVALID',
    message: string,
  ) {
    super(message)
    this.name = 'SafeHttpError'
  }
}

export class NodeHostResolver implements HostResolver {
  async resolve(hostname: string): Promise<readonly ResolvedAddress[]> {
    const results = await lookup(hostname, { all: true, verbatim: true })
    return results.map(({ address, family }) => ({
      address,
      family: family as 4 | 6,
    }))
  }
}

function normalizedHeaders(
  source: http.IncomingHttpHeaders,
): Readonly<Record<string, string>> {
  const result: Record<string, string> = {}
  for (const [name, value] of Object.entries(source)) {
    if (value !== undefined)
      result[name.toLowerCase()] = Array.isArray(value)
        ? value.join(', ')
        : value
  }
  return result
}

export class NodePinnedGetTransport implements PinnedGetTransport {
  get(
    request: SafeHttpRequestRecord,
    options: { readonly signal: AbortSignal; readonly maximumBytes: number },
  ): Promise<SafeHttpResponse> {
    return new Promise((resolve, reject) => {
      const url = new URL(request.url)
      const requester = url.protocol === 'https:' ? https.request : http.request
      const outgoing = requester(
        url,
        {
          method: 'GET',
          headers: request.headers,
          signal: options.signal,
          servername: url.hostname,
          lookup: (_hostname, lookupOptions, callback) => {
            if (typeof lookupOptions === 'object' && lookupOptions.all) {
              const allAddresses = callback as unknown as (
                error: Error | null,
                addresses: Array<{ address: string; family: 4 | 6 }>,
              ) => void
              allAddresses(null, [request.address])
              return
            }
            const oneAddress = callback as unknown as (
              error: Error | null,
              address: string,
              family: 4 | 6,
            ) => void
            oneAddress(null, request.address.address, request.address.family)
          },
        },
        (incoming) => {
          const chunks: Buffer[] = []
          let total = 0
          incoming.on('data', (chunk: Buffer) => {
            total += chunk.byteLength
            if (total > options.maximumBytes) {
              incoming.destroy(
                new SafeHttpError(
                  'CONTENT_TOO_LARGE',
                  'Gitea response exceeded the configured byte limit',
                ),
              )
              return
            }
            chunks.push(chunk)
          })
          incoming.once('error', reject)
          incoming.on('end', () => {
            resolve({
              status: incoming.statusCode ?? 0,
              headers: normalizedHeaders(incoming.headers),
              body: Buffer.concat(chunks),
            })
          })
        },
      )
      outgoing.once('error', (error) => {
        if (error instanceof SafeHttpError) return reject(error)
        const errorCode = (error as { readonly code?: unknown }).code
        const code = typeof errorCode === 'string' ? errorCode : ''
        reject(
          new SafeHttpError(
            code.startsWith('ERR_TLS') || code.includes('CERT')
              ? 'TLS_ERROR'
              : 'REMOTE_UNAVAILABLE',
            'Gitea request failed',
          ),
        )
      })
      outgoing.end()
    })
  }
}

function safeTarget(input: URL): void {
  if (
    (input.protocol !== 'https:' && input.protocol !== 'http:') ||
    input.username ||
    input.password ||
    input.hash
  ) {
    throw new NetworkPolicyError('Gitea request target is not permitted')
  }
}

function addressSort(left: ResolvedAddress, right: ResolvedAddress): number {
  return left.family - right.family || left.address.localeCompare(right.address)
}

export class SafeHttpClient {
  readonly #resolver: HostResolver
  readonly #transport: PinnedGetTransport
  readonly #policy: GiteaNetworkPolicy

  constructor(options: {
    readonly policy: GiteaNetworkPolicy
    readonly resolver?: HostResolver
    readonly transport?: PinnedGetTransport
  }) {
    this.#policy = options.policy
    this.#resolver = options.resolver ?? new NodeHostResolver()
    this.#transport = options.transport ?? new NodePinnedGetTransport()
  }

  async get(
    target: URL,
    headers: Readonly<Record<string, string>> = {},
  ): Promise<SafeHttpResponse> {
    const maximumRedirects = this.#policy.maxRedirects ?? 3
    const maximumBytes = this.#policy.maxResponseBytes ?? 1_048_576
    const timeoutMs = this.#policy.requestTimeoutMs ?? 15_000
    if (maximumRedirects < 0 || maximumRedirects > 10) {
      throw new RangeError('Maximum redirects must be between zero and ten')
    }
    if (maximumBytes < 1 || timeoutMs < 1) {
      throw new RangeError('HTTP limits must be positive')
    }
    let current = new URL(target)
    let activeHeaders = { ...headers }
    for (let redirect = 0; ; redirect += 1) {
      safeTarget(current)
      const addresses = [
        ...(await this.#resolver.resolve(current.hostname)),
      ].sort(addressSort)
      assertResolvedAddressesAllowed(current.hostname, addresses, this.#policy)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      timer.unref()
      let response: SafeHttpResponse
      try {
        response = await this.#transport.get(
          {
            method: 'GET',
            url: current.toString(),
            address: addresses[0]!,
            headers: activeHeaders,
          },
          { signal: controller.signal, maximumBytes },
        )
      } catch (error) {
        if (controller.signal.aborted) {
          throw new SafeHttpError(
            'REMOTE_UNAVAILABLE',
            'Gitea request timed out',
          )
        }
        throw error
      } finally {
        clearTimeout(timer)
      }
      if (![301, 302, 303, 307, 308].includes(response.status)) return response
      if (redirect >= maximumRedirects) {
        throw new SafeHttpError(
          'REMOTE_UNAVAILABLE',
          'Gitea redirect limit exceeded',
        )
      }
      const location = response.headers.location
      if (!location)
        throw new SafeHttpError(
          'RESPONSE_INVALID',
          'Gitea redirect omitted Location',
        )
      const next = new URL(location, current)
      safeTarget(next)
      if (current.protocol === 'https:' && next.protocol !== 'https:') {
        throw new NetworkPolicyError(
          'Gitea HTTPS redirects cannot downgrade transport security',
        )
      }
      if (next.origin !== current.origin) {
        const withoutAuthorization = { ...activeHeaders }
        delete withoutAuthorization.authorization
        activeHeaders = withoutAuthorization
      }
      current = next
    }
  }
}
