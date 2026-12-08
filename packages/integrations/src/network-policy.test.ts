import { describe, expect, it } from 'vitest'

import {
  assertResolvedAddressesAllowed,
  classifyAddress,
  normalizeGiteaBaseUrl,
  type GiteaNetworkPolicy,
} from './network-policy'

const denied: GiteaNetworkPolicy = { privateNetworkPolicy: 'deny' }

describe('Gitea network policy', () => {
  it.each([
    ['127.0.0.1', 'loopback'],
    ['169.254.169.254', 'metadata'],
    ['10.1.2.3', 'private'],
    ['192.168.1.2', 'private'],
    ['::1', 'loopback'],
    ['fe80::1', 'link-local'],
    ['fd00::1', 'private'],
    ['::ffff:127.0.0.1', 'loopback'],
    ['2001:db8::1', 'reserved'],
    ['8.8.8.8', 'public'],
    ['2606:4700:4700::1111', 'public'],
  ] as const)('classifies %s as %s', (address, expected) => {
    expect(classifyAddress(address)).toBe(expected)
  })

  it('rejects one blocked answer in a mixed DNS response', () => {
    expect(() =>
      assertResolvedAddressesAllowed(
        'gitea.example',
        [
          { address: '8.8.8.8', family: 4 },
          { address: '127.0.0.1', family: 4 },
        ],
        denied,
      ),
    ).toThrow('blocked loopback')
  })

  it('allows only private addresses for an explicitly allowed private hostname', () => {
    const policy: GiteaNetworkPolicy = {
      privateNetworkPolicy: 'allow-explicit-hosts',
      allowedHosts: ['Git.Internal.'],
    }
    expect(() =>
      assertResolvedAddressesAllowed(
        'git.internal',
        [{ address: '172.20.1.4', family: 4 }],
        policy,
      ),
    ).not.toThrow()
    expect(() =>
      assertResolvedAddressesAllowed(
        'other.internal',
        [{ address: '172.20.1.4', family: 4 }],
        policy,
      ),
    ).toThrow('blocked private')
    expect(() =>
      assertResolvedAddressesAllowed(
        'git.internal',
        [{ address: '169.254.169.254', family: 4 }],
        policy,
      ),
    ).toThrow('blocked metadata')
  })

  it('normalizes subpath installations and rejects unsafe URL fields', () => {
    expect(normalizeGiteaBaseUrl('https://GIT.EXAMPLE/gitea///', denied)).toBe(
      'https://git.example/gitea',
    )
    for (const value of [
      'ftp://git.example',
      'https://user:pass@git.example',
      'https://git.example?token=secret',
      'https://git.example/#fragment',
    ]) {
      expect(() => normalizeGiteaBaseUrl(value, denied)).toThrow()
    }
  })

  it('requires both operator policy and per-connection opt-in for HTTP', () => {
    const base = {
      privateNetworkPolicy: 'allow-explicit-hosts' as const,
      allowedHosts: ['git.internal'],
    }
    expect(() => normalizeGiteaBaseUrl('http://git.internal', base)).toThrow()
    expect(
      normalizeGiteaBaseUrl('http://git.internal', {
        ...base,
        allowInsecureHttp: true,
      }),
    ).toBe('http://git.internal')
  })
})
