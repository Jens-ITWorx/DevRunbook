import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export interface SecretBinding {
  readonly workspaceId: string
  readonly integrationId: string
  readonly secretKind: string
}

export interface SecretEnvelopeV1 {
  readonly algorithm: 'AES-256-GCM'
  readonly envelopeVersion: 1
  readonly keyVersion: string
  readonly nonce: string
  readonly ciphertext: string
  readonly authenticationTag: string
}

export interface IntegrationKeyRing {
  readonly activeVersion: string
  readonly keys: Readonly<Record<string, Uint8Array | string>>
}

function keyBytes(key: Uint8Array | string): Buffer {
  const bytes =
    typeof key === 'string' ? Buffer.from(key, 'base64') : Buffer.from(key)
  if (bytes.byteLength !== 32)
    throw new TypeError('Integration encryption keys must contain 32 bytes')
  return bytes
}

function assertBinding(binding: SecretBinding): void {
  for (const value of [
    binding.workspaceId,
    binding.integrationId,
    binding.secretKind,
  ]) {
    if (value.length === 0 || value.length > 255)
      throw new TypeError(
        'Secret binding values must contain 1 to 255 characters',
      )
  }
}

function additionalData(
  binding: SecretBinding,
  envelopeVersion: number,
  keyVersion: string,
): Buffer {
  assertBinding(binding)
  const fields = [
    binding.workspaceId,
    binding.integrationId,
    binding.secretKind,
    String(envelopeVersion),
    keyVersion,
  ]
  return Buffer.from(
    fields
      .map((field) => `${Buffer.byteLength(field, 'utf8')}:${field}`)
      .join('|'),
    'utf8',
  )
}

export function encryptIntegrationSecret(
  plaintext: string,
  binding: SecretBinding,
  keyRing: IntegrationKeyRing,
): SecretEnvelopeV1 {
  if (plaintext.length === 0)
    throw new TypeError('Integration secret cannot be empty')
  const key = keyRing.keys[keyRing.activeVersion]
  if (!key)
    throw new TypeError('Active integration encryption key is unavailable')
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keyBytes(key), nonce)
  cipher.setAAD(additionalData(binding, 1, keyRing.activeVersion))
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ])
  return Object.freeze({
    algorithm: 'AES-256-GCM',
    envelopeVersion: 1,
    keyVersion: keyRing.activeVersion,
    nonce: nonce.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
    authenticationTag: cipher.getAuthTag().toString('base64'),
  })
}

export function decryptIntegrationSecret(
  envelope: SecretEnvelopeV1,
  binding: SecretBinding,
  keyRing: IntegrationKeyRing,
): string {
  if (envelope.algorithm !== 'AES-256-GCM' || envelope.envelopeVersion !== 1) {
    throw new TypeError('Integration secret envelope is unsupported')
  }
  const key = keyRing.keys[envelope.keyVersion]
  if (!key)
    throw new TypeError('Integration encryption key version is unavailable')
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      keyBytes(key),
      Buffer.from(envelope.nonce, 'base64'),
    )
    decipher.setAAD(
      additionalData(binding, envelope.envelopeVersion, envelope.keyVersion),
    )
    decipher.setAuthTag(Buffer.from(envelope.authenticationTag, 'base64'))
    return Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8')
  } catch {
    throw new TypeError('Integration secret envelope authentication failed')
  }
}
