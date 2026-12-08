import { assertJsonValue } from '@devrunbook/content'
import { z } from 'zod'

import { completeInstanceSetup } from '@/server/instance-service'
import { readSetupJson, SetupRequestTooLargeError } from '@/setup/setup-request'
import {
  assertNonSecretConfiguration,
  authorizeBootstrap,
} from '../../../../../setup/setup-policy'

export const dynamic = 'force-dynamic'

const setupRequest = z.strictObject({
  bootstrapToken: z.string(),
  instanceName: z.string().trim().min(1).max(100),
  publicBaseUrl: z.url(),
  owner: z.strictObject({
    email: z.email(),
    displayName: z.string().trim().min(1).max(100),
    password: z.string().min(12).max(128),
  }),
  configuration: z.record(z.string(), z.unknown()).optional().default({}),
})

function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object' || !('code' in error))
    return undefined
  return typeof error.code === 'string' ? error.code : undefined
}

export async function POST(request: Request) {
  let parsed: z.infer<typeof setupRequest>
  try {
    parsed = setupRequest.parse(await readSetupJson(request))
    assertNonSecretConfiguration(parsed.configuration)
    assertJsonValue(parsed.configuration, 'configuration')
  } catch (error) {
    if (error instanceof SetupRequestTooLargeError) {
      return Response.json(
        {
          error: {
            code: 'request_too_large',
            message: error.message,
          },
        },
        { status: 413 },
      )
    }
    return Response.json(
      {
        error: {
          code: 'validation_failed',
          message: 'Setup request is invalid',
          details: error instanceof Error ? [error.message] : [],
        },
      },
      { status: 422 },
    )
  }

  if (
    !authorizeBootstrap(
      request,
      parsed.bootstrapToken,
      process.env.BOOTSTRAP_TOKEN,
    )
  ) {
    return Response.json(
      {
        error: {
          code: 'bootstrap_denied',
          message: 'Bootstrap authorization failed',
        },
      },
      { status: 403 },
    )
  }

  try {
    await completeInstanceSetup({
      instanceName: parsed.instanceName,
      publicBaseUrl: parsed.publicBaseUrl,
      owner: {
        email: parsed.owner.email.trim().toLowerCase(),
        displayName: parsed.owner.displayName,
        password: parsed.owner.password,
      },
      configuration: parsed.configuration,
    })
    return Response.json(
      {
        state: 'ready',
        setupRequired: false,
        schemaVersion: '0001',
        applicationVersion: '0.1.0',
        warnings: [],
      },
      { status: 201 },
    )
  } catch (error) {
    const code = errorCode(error)
    if (code === 'setup_already_complete' || code === 'setup_in_progress') {
      return Response.json(
        { error: { code, message: 'Setup cannot be completed in this state' } },
        { status: 409 },
      )
    }
    if (
      code === 'catalog_import_incomplete' ||
      code === 'playbook_identity_conflict' ||
      code === 'playbook_version_conflict'
    ) {
      return Response.json(
        { error: { code, message: 'Built-in catalog validation failed' } },
        { status: 422 },
      )
    }
    return Response.json(
      {
        error: {
          code: 'setup_failed',
          message: 'Setup could not be completed',
        },
      },
      { status: 500 },
    )
  }
}
