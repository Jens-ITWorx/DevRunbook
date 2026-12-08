import { isIP } from 'node:net'

export type PrivateNetworkPolicy = 'deny' | 'allow-explicit-hosts'

export interface GiteaNetworkPolicy {
  readonly privateNetworkPolicy: PrivateNetworkPolicy
  readonly allowedHosts?: readonly string[]
  readonly allowInsecureHttp?: boolean
  readonly requestTimeoutMs?: number
  readonly maxResponseBytes?: number
  readonly maxRedirects?: number
}

export type AddressClass =
  | 'public'
  | 'private'
  | 'loopback'
  | 'link-local'
  | 'metadata'
  | 'unspecified'
  | 'multicast'
  | 'reserved'

export interface ResolvedAddress {
  readonly address: string
  readonly family: 4 | 6
}

export class NetworkPolicyError extends Error {
  readonly code = 'NETWORK_BLOCKED' as const

  constructor(message: string) {
    super(message)
    this.name = 'NetworkPolicyError'
  }
}

function normalizedHostname(hostname: string): string {
  return hostname
    .replace(/^\[|\]$/gu, '')
    .toLowerCase()
    .replace(/\.$/u, '')
}

function parseIpv4(value: string): readonly number[] | null {
  const pieces = value.split('.')
  if (pieces.length !== 4) return null
  const bytes = pieces.map((piece) => {
    if (!/^(0|[1-9]\d{0,2})$/u.test(piece)) return -1
    const parsed = Number(piece)
    return parsed <= 255 ? parsed : -1
  })
  return bytes.some((byte) => byte < 0) ? null : bytes
}

function ipv6Words(value: string): readonly number[] {
  const withoutZone = value.split('%', 1)[0]!.toLowerCase()
  const mappedIndex = withoutZone.lastIndexOf(':')
  let input = withoutZone
  if (withoutZone.includes('.')) {
    const ipv4 = parseIpv4(withoutZone.slice(mappedIndex + 1))
    if (!ipv4) throw new NetworkPolicyError('Invalid IPv6 address')
    input = `${withoutZone.slice(0, mappedIndex)}:${((ipv4[0]! << 8) | ipv4[1]!).toString(16)}:${((ipv4[2]! << 8) | ipv4[3]!).toString(16)}`
  }
  const halves = input.split('::')
  if (halves.length > 2) throw new NetworkPolicyError('Invalid IPv6 address')
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves[1] ? halves[1].split(':') : []
  const omitted = 8 - left.length - right.length
  if ((halves.length === 1 && omitted !== 0) || omitted < 0) {
    throw new NetworkPolicyError('Invalid IPv6 address')
  }
  return [...left, ...Array.from({ length: omitted }, () => '0'), ...right].map(
    (word) => Number.parseInt(word, 16),
  )
}

export function classifyAddress(address: string): AddressClass {
  const family = isIP(address)
  if (family === 4) {
    const [a, b, c, d] = parseIpv4(address)!
    if (a === 169 && b === 254 && c === 169 && d === 254) return 'metadata'
    if (a === 0) return 'unspecified'
    if (a === 127) return 'loopback'
    if (a === 169 && b === 254) return 'link-local'
    if (
      a === 10 ||
      (a === 172 && b! >= 16 && b! <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b! >= 64 && b! <= 127)
    ) {
      return 'private'
    }
    if (a! >= 224 && a! <= 239) return 'multicast'
    if (
      a! >= 240 ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113) ||
      (a === 198 && (b === 18 || b === 19))
    ) {
      return 'reserved'
    }
    return 'public'
  }
  if (family === 6) {
    const words = ipv6Words(address)
    if (words.every((word) => word === 0)) return 'unspecified'
    if (words.slice(0, 7).every((word) => word === 0) && words[7] === 1) {
      return 'loopback'
    }
    if (words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff) {
      const mapped = `${words[6]! >> 8}.${words[6]! & 255}.${words[7]! >> 8}.${words[7]! & 255}`
      return classifyAddress(mapped)
    }
    if ((words[0]! & 0xfe00) === 0xfc00) return 'private'
    if ((words[0]! & 0xffc0) === 0xfe80) return 'link-local'
    if ((words[0]! & 0xff00) === 0xff00) return 'multicast'
    if (words[0] === 0x2001 && words[1] === 0x0db8) return 'reserved'
    return 'public'
  }
  throw new NetworkPolicyError('Resolved address is not a valid IP address')
}

export function normalizeGiteaBaseUrl(
  input: string,
  policy: GiteaNetworkPolicy,
): string {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw new NetworkPolicyError('Gitea base URL must be absolute')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new NetworkPolicyError('Gitea base URL must use HTTPS')
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new NetworkPolicyError(
      'Gitea base URL cannot contain userinfo, query parameters or a fragment',
    )
  }
  const host = normalizedHostname(url.hostname)
  const explicitlyAllowed = (policy.allowedHosts ?? []).some(
    (allowed) => normalizedHostname(allowed) === host,
  )
  if (
    url.protocol === 'http:' &&
    (!policy.allowInsecureHttp ||
      policy.privateNetworkPolicy !== 'allow-explicit-hosts' ||
      !explicitlyAllowed)
  ) {
    throw new NetworkPolicyError(
      'Private HTTP requires request opt-in and an operator-allowed host',
    )
  }
  url.hostname = host
  url.pathname = url.pathname.replace(/\/+$/gu, '') || '/'
  return url.toString().replace(/\/$/u, '')
}

export function assertResolvedAddressesAllowed(
  hostname: string,
  addresses: readonly ResolvedAddress[],
  policy: GiteaNetworkPolicy,
): void {
  if (addresses.length === 0) {
    throw new NetworkPolicyError('Gitea hostname did not resolve')
  }
  const host = normalizedHostname(hostname)
  const explicitlyAllowed = (policy.allowedHosts ?? []).some(
    (allowed) => normalizedHostname(allowed) === host,
  )
  for (const candidate of addresses) {
    if (isIP(candidate.address) !== candidate.family) {
      throw new NetworkPolicyError('Resolver returned an invalid address')
    }
    const classification = classifyAddress(candidate.address)
    if (classification === 'public') continue
    if (
      classification === 'private' &&
      policy.privateNetworkPolicy === 'allow-explicit-hosts' &&
      explicitlyAllowed
    ) {
      continue
    }
    throw new NetworkPolicyError(
      `Gitea hostname resolves to a blocked ${classification} address`,
    )
  }
}
