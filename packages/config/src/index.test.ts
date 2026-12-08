import { describe, expect, it } from 'vitest'
import { parseEnvironment, tryParseEnvironment } from './index'

const valid = {
  DATABASE_URL: 'postgresql://user:password@localhost:5432/devrunbook',
  PUBLIC_BASE_URL: 'http://localhost:3000',
  SESSION_SECRET: '01234567890123456789012345678901',
  INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  INTEGRATION_ENCRYPTION_KEY_VERSION: 'v1',
  CONTENT_ROOT: '/content',
  ARTIFACT_ROOT: '/artifacts',
}

describe('parseEnvironment', () => {
  it('applies documented safe defaults', () => {
    const parsed = parseEnvironment(valid)
    expect(parsed.REGISTRATION_MODE).toBe('closed')
    expect(parsed.MAX_ARCHIVE_FILES).toBe(500)
    expect(parsed.MAINTENANCE_MODE).toBe(false)
    expect(parsed.GITEA_REQUEST_TIMEOUT_MS).toBe(15_000)
    expect(parsed.GITEA_MAX_REDIRECTS).toBe(3)
    expect(parsed.GITEA_MAX_FILE_BYTES).toBe(1_048_576)
    expect(parsed.GITEA_MAX_FILES_PER_SNAPSHOT).toBe(200)
    expect(parsed.INTEGRATION_ENCRYPTION_OLD_KEYS).toEqual({})
  })

  it('rejects short secrets', () => {
    const result = tryParseEnvironment({ ...valid, SESSION_SECRET: 'short' })
    expect(result.success).toBe(false)
  })

  it('parses a bounded old integration key ring and rejects malformed keys', () => {
    const oldKey = Buffer.alloc(32, 9).toString('base64')
    expect(
      parseEnvironment({
        ...valid,
        INTEGRATION_ENCRYPTION_OLD_KEYS: JSON.stringify({ legacy: oldKey }),
      }).INTEGRATION_ENCRYPTION_OLD_KEYS,
    ).toEqual({ legacy: oldKey })
    expect(
      tryParseEnvironment({
        ...valid,
        INTEGRATION_ENCRYPTION_OLD_KEYS: '{"legacy":"short"}',
      }).success,
    ).toBe(false)
  })
})
