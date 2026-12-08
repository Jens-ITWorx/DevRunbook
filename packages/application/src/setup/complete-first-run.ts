import { DomainError } from '@devrunbook/domain'

export interface FirstRunOwner {
  email: string
  displayName: string
  passwordHash: string
}

export interface CompleteFirstRunRequest {
  instanceName: string
  publicBaseUrl: string
  owner: FirstRunOwner
  configuration: Readonly<Record<string, unknown>>
  configurationDigest: string
}

export interface FirstRunTransaction {
  isSetupComplete(): Promise<boolean>
  createOwner(owner: FirstRunOwner): Promise<{ id: string }>
  createPersonalWorkspace(input: {
    ownerId: string
    name: string
  }): Promise<{ id: string }>
  addOwnerMembership(input: {
    ownerId: string
    workspaceId: string
  }): Promise<void>
  importBuiltInPlaybooks(): Promise<{ imported: number }>
  completeSetup(input: {
    ownerId: string
    configuration: Readonly<Record<string, unknown>>
    configurationDigest: string
  }): Promise<void>
  appendAuditEvent(input: {
    actorUserId: string
    workspaceId: string
    action: 'instance.setup.completed'
  }): Promise<void>
}

export interface FirstRunStore {
  withSetupLock<T>(
    work: (transaction: FirstRunTransaction) => Promise<T>,
  ): Promise<T>
}

export interface FirstRunResult {
  ownerId: string
  workspaceId: string
  importedPlaybooks: number
}

export async function completeFirstRun(
  store: FirstRunStore,
  request: CompleteFirstRunRequest,
): Promise<FirstRunResult> {
  return store.withSetupLock(async (transaction) => {
    if (await transaction.isSetupComplete()) {
      throw new DomainError(
        'setup_already_complete',
        'Initial setup is already complete',
      )
    }

    const owner = await transaction.createOwner(request.owner)
    const workspace = await transaction.createPersonalWorkspace({
      ownerId: owner.id,
      name: `${request.owner.displayName}'s workspace`,
    })
    await transaction.addOwnerMembership({
      ownerId: owner.id,
      workspaceId: workspace.id,
    })
    const catalog = await transaction.importBuiltInPlaybooks()
    if (catalog.imported !== 28) {
      throw new DomainError(
        'catalog_import_incomplete',
        `Setup requires 28 built-in playbooks; imported ${catalog.imported}`,
      )
    }
    await transaction.completeSetup({
      ownerId: owner.id,
      configuration: request.configuration,
      configurationDigest: request.configurationDigest,
    })
    await transaction.appendAuditEvent({
      actorUserId: owner.id,
      workspaceId: workspace.id,
      action: 'instance.setup.completed',
    })
    return {
      ownerId: owner.id,
      workspaceId: workspace.id,
      importedPlaybooks: catalog.imported,
    }
  })
}
