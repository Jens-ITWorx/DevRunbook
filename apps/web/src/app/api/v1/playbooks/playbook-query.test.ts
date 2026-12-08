import { describe, expect, it } from 'vitest'

import { parsePlaybookQuery, PlaybookQueryError } from './playbook-query'

describe('playbook list query', () => {
  it('parses repeated and comma-separated governed filters', () => {
    expect(
      parsePlaybookQuery(
        'https://runbook.example.test/api/v1/playbooks?q=root%20cause&category=implementation,audit&riskTier=moderate&lifecycle=reviewed&source=built_in',
      ),
    ).toEqual({
      catalog: {
        q: 'root cause',
        category: ['implementation', 'audit'],
        riskTier: ['moderate'],
        lifecycle: ['reviewed'],
        source: ['built_in'],
      },
      limit: 50,
    })
  })

  it('parses the complete governed filter, sort and pagination contract', () => {
    expect(
      parsePlaybookQuery(
        'https://runbook.example.test/api/v1/playbooks?type=guided&mode=execute&autonomy=verify&stack=TypeScript&quality=technical-reviewed&favorite=true&sort=updated&limit=12&cursor=b2Zmc2V0OjEy',
      ),
    ).toEqual({
      catalog: {
        type: ['guided'],
        mode: ['execute'],
        autonomy: ['verify'],
        stack: ['TypeScript'],
        quality: ['technical-reviewed'],
        favorite: true,
        sort: 'updated',
      },
      cursor: 'b2Zmc2V0OjEy',
      limit: 12,
    })
  })

  it.each([
    'riskTier=unknown',
    'lifecycle=published',
    'source=remote_registry',
    'unexpected=value',
    `q=${'x'.repeat(201)}`,
    'cursor=not+base64',
    'type=unknown',
    'mode=unknown',
    'autonomy=unknown',
    'quality=unknown',
    'favorite=yes',
    'sort=oldest',
    'limit=0',
    'limit=101',
  ])('rejects invalid or unsupported query input: %s', (query) => {
    expect(() =>
      parsePlaybookQuery(
        `https://runbook.example.test/api/v1/playbooks?${query}`,
      ),
    ).toThrow(PlaybookQueryError)
  })
})
