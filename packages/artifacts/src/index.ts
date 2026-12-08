export interface ArtifactDescriptor {
  storageKey: string
  filename: string
  mediaType: string
  sizeBytes: number
  sha256: string
}

export * from './local-artifact-storage'
export * from './agents-suggestion'
export * from './run-pack'
export * from './playbook-package-archive'
