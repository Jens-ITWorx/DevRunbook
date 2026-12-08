import {
  type ForgeAdapter,
  type ForgeBranch,
  type ForgeCapabilityName,
  type ForgeCapabilityState,
  type ForgeConnectionResult,
  type ForgeFile,
  type ForgeRepository,
  type ForgeRepositoryPage,
  type ForgeRepositoryRef,
  type ForgeSafeErrorCode,
  type ForgeTreeEntry,
} from './forge-adapter'
import {
  normalizeGiteaBaseUrl,
  type GiteaNetworkPolicy,
  NetworkPolicyError,
} from './network-policy'
import {
  SafeHttpClient,
  SafeHttpError,
  type SafeHttpResponse,
} from './safe-http-client'

export class GiteaRequestError extends Error {
  constructor(
    readonly code: ForgeSafeErrorCode,
    readonly status: number | null,
    message: string,
  ) {
    super(message)
    this.name = 'GiteaRequestError'
  }
}

type JsonObject = Record<string, unknown>

function object(value: unknown, context: string): JsonObject {
  if (value === null || Array.isArray(value) || typeof value !== 'object') {
    throw new GiteaRequestError(
      'RESPONSE_INVALID',
      null,
      `${context} was not an object`,
    )
  }
  return value as JsonObject
}

function string(value: unknown, context: string): string {
  if (typeof value !== 'string') {
    throw new GiteaRequestError(
      'RESPONSE_INVALID',
      null,
      `${context} was not a string`,
    )
  }
  return value
}

function number(value: unknown, context: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new GiteaRequestError(
      'RESPONSE_INVALID',
      null,
      `${context} was not a number`,
    )
  }
  return value
}

function parseJson(response: SafeHttpResponse): unknown {
  const contentType = response.headers['content-type']?.toLowerCase() ?? ''
  if (!contentType.includes('application/json')) {
    throw new GiteaRequestError(
      'RESPONSE_INVALID',
      response.status,
      'Gitea response was not JSON',
    )
  }
  try {
    return JSON.parse(Buffer.from(response.body).toString('utf8')) as unknown
  } catch {
    throw new GiteaRequestError(
      'RESPONSE_INVALID',
      response.status,
      'Gitea returned invalid JSON',
    )
  }
}

function statusError(response: SafeHttpResponse): GiteaRequestError {
  const code: ForgeSafeErrorCode =
    response.status === 401
      ? 'AUTH_INVALID'
      : response.status === 403
        ? 'PERMISSION_MISSING'
        : response.status === 404
          ? 'CAPABILITY_UNSUPPORTED'
          : response.status === 429
            ? 'RATE_LIMITED'
            : response.status >= 500
              ? 'REMOTE_UNAVAILABLE'
              : 'RESPONSE_INVALID'
  return new GiteaRequestError(
    code,
    response.status,
    `Gitea request failed with status ${response.status}`,
  )
}

function mappedError(error: unknown): GiteaRequestError {
  if (error instanceof GiteaRequestError) return error
  if (error instanceof NetworkPolicyError)
    return new GiteaRequestError('NETWORK_BLOCKED', null, error.message)
  if (error instanceof SafeHttpError)
    return new GiteaRequestError(error.code, null, error.message)
  return new GiteaRequestError(
    'REMOTE_UNAVAILABLE',
    null,
    'Gitea request failed',
  )
}

function repositoryFrom(value: unknown): ForgeRepository {
  const item = object(value, 'Gitea repository')
  const owner = object(item.owner, 'Gitea repository owner')
  return {
    id: String(number(item.id, 'Gitea repository id')),
    owner: string(
      owner.login ?? owner.username,
      'Gitea repository owner login',
    ),
    name: string(item.name, 'Gitea repository name'),
    fullName: string(item.full_name, 'Gitea repository full name'),
    defaultBranch:
      typeof item.default_branch === 'string' ? item.default_branch : null,
    archived: item.archived === true,
    private: item.private === true,
    htmlUrl: typeof item.html_url === 'string' ? item.html_url : null,
  }
}

function encodeSegment(value: string, label: string): string {
  if (
    value.length === 0 ||
    value.length > 255 ||
    [...value].some((character) => {
      const codePoint = character.codePointAt(0)!
      return codePoint <= 0x1f || codePoint === 0x7f
    })
  ) {
    throw new TypeError(`${label} is invalid`)
  }
  return encodeURIComponent(value)
}

function encodeFilePath(path: string): string {
  if (path.startsWith('/') || path.includes('\\'))
    throw new TypeError('Gitea file path is invalid')
  const segments = path.split('/')
  if (
    segments.some(
      (segment) => segment === '' || segment === '.' || segment === '..',
    )
  ) {
    throw new TypeError('Gitea file path is invalid')
  }
  return segments
    .map((segment) => encodeSegment(segment, 'Gitea file path'))
    .join('/')
}

interface RepositoryCursor {
  readonly page: number
  readonly query: string
}

function decodeCursor(
  cursor: string | null | undefined,
  query: string,
): RepositoryCursor {
  if (!cursor) return { page: 1, query }
  try {
    const parsed = object(
      JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')),
      'Repository cursor',
    )
    if (
      !Number.isInteger(parsed.page) ||
      (parsed.page as number) < 2 ||
      parsed.query !== query
    )
      throw new Error()
    return { page: parsed.page as number, query }
  } catch {
    throw new TypeError('Repository cursor is invalid')
  }
}

function encodeCursor(page: number, query: string): string {
  return Buffer.from(JSON.stringify({ page, query }), 'utf8').toString(
    'base64url',
  )
}

export interface GiteaClientOptions {
  readonly baseUrl: string
  readonly token: string
  readonly networkPolicy: GiteaNetworkPolicy
  readonly http?: Pick<SafeHttpClient, 'get'>
  readonly pageSize?: number
}

export class GiteaClient {
  readonly #apiBase: string
  readonly #authorization: string
  readonly #http: Pick<SafeHttpClient, 'get'>
  readonly #pageSize: number

  constructor(options: GiteaClientOptions) {
    if (options.token.length === 0)
      throw new TypeError('Gitea token cannot be empty')
    this.#apiBase = `${normalizeGiteaBaseUrl(options.baseUrl, options.networkPolicy)}/api/v1`
    this.#authorization = `token ${options.token}`
    this.#http =
      options.http ?? new SafeHttpClient({ policy: options.networkPolicy })
    this.#pageSize = options.pageSize ?? 50
    if (
      !Number.isInteger(this.#pageSize) ||
      this.#pageSize < 1 ||
      this.#pageSize > 100
    ) {
      throw new RangeError('Gitea page size must be between 1 and 100')
    }
  }

  async #get(
    path: string,
    authenticated = true,
  ): Promise<{ json: unknown; response: SafeHttpResponse }> {
    try {
      const response = await this.#http.get(
        new URL(`${this.#apiBase}${path}`),
        authenticated
          ? { authorization: this.#authorization, accept: 'application/json' }
          : { accept: 'application/json' },
      )
      if (response.status < 200 || response.status >= 300)
        throw statusError(response)
      return { json: parseJson(response), response }
    } catch (error) {
      throw mappedError(error)
    }
  }

  async getVersion(): Promise<string> {
    const { json } = await this.#get('/version')
    return string(
      object(json, 'Gitea version response').version,
      'Gitea version',
    )
  }

  async getCurrentUser(): Promise<{
    readonly id: string
    readonly login: string
  }> {
    const { json } = await this.#get('/user')
    const user = object(json, 'Gitea user')
    return {
      id: String(number(user.id, 'Gitea user id')),
      login: string(user.login, 'Gitea user login'),
    }
  }

  async listRepositories(
    userId: string,
    cursor?: string | null,
    query = '',
  ): Promise<ForgeRepositoryPage> {
    const state = decodeCursor(cursor, query)
    const parameters = new URLSearchParams({
      uid: userId,
      private: 'true',
      exclusive: 'false',
      sort: 'alpha',
      order: 'asc',
      page: String(state.page),
      limit: String(this.#pageSize),
    })
    if (query) parameters.set('q', query)
    const { json, response } = await this.#get(`/repos/search?${parameters}`)
    const root = object(json, 'Gitea repository search')
    const data = Array.isArray(root.data)
      ? root.data
      : Array.isArray(json)
        ? json
        : null
    if (!data)
      throw new GiteaRequestError(
        'RESPONSE_INVALID',
        response.status,
        'Gitea repository page was invalid',
      )
    const totalHeader = response.headers['x-total-count']
    const total = totalHeader === undefined ? null : Number(totalHeader)
    const hasNext = Number.isFinite(total)
      ? state.page * this.#pageSize < total!
      : data.length === this.#pageSize
    return {
      items: data.map(repositoryFrom),
      nextCursor: hasNext ? encodeCursor(state.page + 1, query) : null,
    }
  }

  async getRepository(ref: ForgeRepositoryRef): Promise<ForgeRepository> {
    const { json } = await this.#get(this.#repositoryPath(ref))
    return repositoryFrom(json)
  }

  #repositoryPath(ref: ForgeRepositoryRef): string {
    return `/repos/${encodeSegment(ref.owner, 'Gitea owner')}/${encodeSegment(ref.name, 'Gitea repository')}`
  }

  async listBranches(ref: ForgeRepositoryRef): Promise<readonly ForgeBranch[]> {
    const { json } = await this.#get(
      `${this.#repositoryPath(ref)}/branches?limit=${this.#pageSize}&page=1`,
    )
    if (!Array.isArray(json))
      throw new GiteaRequestError(
        'RESPONSE_INVALID',
        null,
        'Gitea branches response was invalid',
      )
    return json.map((entry) => {
      const branch = object(entry, 'Gitea branch')
      const commit = object(branch.commit, 'Gitea branch commit')
      return {
        name: string(branch.name, 'Gitea branch name'),
        commitSha: string(commit.id, 'Gitea branch commit id'),
        protected:
          typeof branch.protected === 'boolean' ? branch.protected : null,
      }
    })
  }

  async getBranch(
    ref: ForgeRepositoryRef,
    branch: string,
  ): Promise<ForgeBranch> {
    const { json } = await this.#get(
      `${this.#repositoryPath(ref)}/branches/${encodeSegment(branch, 'Gitea branch')}`,
    )
    const value = object(json, 'Gitea branch')
    const commit = object(value.commit, 'Gitea branch commit')
    return {
      name: string(value.name, 'Gitea branch name'),
      commitSha: string(commit.id, 'Gitea branch commit id'),
      protected: typeof value.protected === 'boolean' ? value.protected : null,
    }
  }

  async listTree(
    ref: ForgeRepositoryRef,
    sha: string,
    page = 1,
  ): Promise<readonly ForgeTreeEntry[]> {
    if (!Number.isInteger(page) || page < 1)
      throw new RangeError('Gitea tree page is invalid')
    const { json } = await this.#get(
      `${this.#repositoryPath(ref)}/git/trees/${encodeSegment(sha, 'Gitea tree ref')}?recursive=false&page=${page}&per_page=${this.#pageSize}`,
    )
    const tree = object(json, 'Gitea tree')
    if (page > 1 && tree.tree === null) return []
    if (!Array.isArray(tree.tree))
      throw new GiteaRequestError(
        'RESPONSE_INVALID',
        null,
        'Gitea tree entries were invalid',
      )
    return tree.tree.map((entry) => {
      const value = object(entry, 'Gitea tree entry')
      return {
        path: string(value.path, 'Gitea tree path'),
        kind:
          value.type === 'blob'
            ? 'file'
            : value.type === 'tree'
              ? 'directory'
              : 'other',
        sha: typeof value.sha === 'string' ? value.sha : null,
        size: typeof value.size === 'number' ? value.size : null,
      }
    })
  }

  async getFile(
    ref: ForgeRepositoryRef,
    revision: string,
    path: string,
    sizeLimit: number,
  ): Promise<ForgeFile> {
    if (!Number.isInteger(sizeLimit) || sizeLimit < 1)
      throw new RangeError('Gitea file size limit is invalid')
    const { json } = await this.#get(
      `${this.#repositoryPath(ref)}/contents/${encodeFilePath(path)}?ref=${encodeURIComponent(revision)}`,
    )
    const value = object(json, 'Gitea file')
    const reportedSize = number(value.size, 'Gitea file size')
    if (reportedSize > sizeLimit)
      throw new GiteaRequestError(
        'CONTENT_TOO_LARGE',
        200,
        'Gitea file exceeded the configured byte limit',
      )
    const encoding = string(value.encoding, 'Gitea file encoding')
    if (encoding !== 'base64')
      throw new GiteaRequestError(
        'RESPONSE_INVALID',
        200,
        'Gitea file encoding was unsupported',
      )
    const bytes = Buffer.from(
      string(value.content, 'Gitea file content').replace(/\s/gu, ''),
      'base64',
    )
    if (bytes.byteLength !== reportedSize || bytes.byteLength > sizeLimit) {
      throw new GiteaRequestError(
        bytes.byteLength > sizeLimit ? 'CONTENT_TOO_LARGE' : 'RESPONSE_INVALID',
        200,
        'Gitea file size did not match its payload',
      )
    }
    return {
      path,
      sha: typeof value.sha === 'string' ? value.sha : null,
      size: bytes.byteLength,
      bytes,
    }
  }

  async listTags(ref: ForgeRepositoryRef): Promise<readonly string[]> {
    return this.#names(
      `${this.#repositoryPath(ref)}/tags?limit=${this.#pageSize}&page=1`,
    )
  }

  async listReleases(ref: ForgeRepositoryRef): Promise<readonly string[]> {
    return this.#names(
      `${this.#repositoryPath(ref)}/releases?limit=${this.#pageSize}&page=1`,
    )
  }

  async #names(path: string): Promise<readonly string[]> {
    const { json } = await this.#get(path)
    if (!Array.isArray(json))
      throw new GiteaRequestError(
        'RESPONSE_INVALID',
        null,
        'Gitea list response was invalid',
      )
    return json.map((item) =>
      string(
        object(item, 'Gitea list item').name ??
          object(item, 'Gitea list item').tag_name,
        'Gitea item name',
      ),
    )
  }

  async getBranchProtections(ref: ForgeRepositoryRef): Promise<unknown> {
    return (await this.#get(`${this.#repositoryPath(ref)}/branch_protections`))
      .json
  }

  async getRootContents(ref: ForgeRepositoryRef): Promise<unknown> {
    return (await this.#get(`${this.#repositoryPath(ref)}/contents`)).json
  }

  async getTopics(ref: ForgeRepositoryRef): Promise<unknown> {
    return (
      await this.#get(
        `${this.#repositoryPath(ref)}/topics?page=1&limit=${this.#pageSize}`,
      )
    ).json
  }

  async getLanguages(ref: ForgeRepositoryRef): Promise<unknown> {
    return (await this.#get(`${this.#repositoryPath(ref)}/languages`)).json
  }

  async getWorkflows(ref: ForgeRepositoryRef): Promise<unknown> {
    return (await this.#get(`${this.#repositoryPath(ref)}/actions/workflows`))
      .json
  }

  async getRepositoryPermission(
    ref: ForgeRepositoryRef,
    login: string,
  ): Promise<unknown> {
    return (
      await this.#get(
        `${this.#repositoryPath(ref)}/collaborators/${encodeSegment(login, 'Gitea login')}/permission`,
      )
    ).json
  }
}

const capabilityNames: readonly ForgeCapabilityName[] = [
  'repositories',
  'repository-metadata',
  'branches',
  'tags',
  'releases',
  'contents',
  'branch-protection',
  'templates',
  'workflows',
  'topics',
  'languages',
  'permissions',
]

function capabilityFromError(
  error: unknown,
  checkedAt: string,
): ForgeCapabilityState {
  const mapped = mappedError(error)
  return {
    status:
      mapped.code === 'PERMISSION_MISSING' || mapped.code === 'AUTH_INVALID'
        ? 'forbidden'
        : mapped.code === 'CAPABILITY_UNSUPPORTED'
          ? 'unsupported'
          : 'temporarily-unavailable',
    checkedAt,
    errorCode: mapped.code,
  }
}

export class GiteaAdapter implements ForgeAdapter {
  readonly #client: GiteaClient
  readonly #now: () => Date
  #identity: { readonly id: string; readonly login: string } | null = null

  constructor(client: GiteaClient, now: () => Date = () => new Date()) {
    this.#client = client
    this.#now = now
  }

  async testConnection(): Promise<ForgeConnectionResult> {
    const [serverVersion, identity] = await Promise.all([
      this.#client.getVersion(),
      this.#client.getCurrentUser(),
    ])
    this.#identity = identity
    await this.#client.listRepositories(identity.id)
    const checkedAt = this.#now().toISOString()
    return {
      serverVersion,
      identity,
      capabilities: { repositories: { status: 'supported', checkedAt } },
    }
  }

  async listRepositories(
    cursor?: string | null,
    query = '',
  ): Promise<ForgeRepositoryPage> {
    const identity = this.#identity ?? (await this.#client.getCurrentUser())
    this.#identity = identity
    return this.#client.listRepositories(identity.id, cursor, query)
  }

  getRepository(ref: ForgeRepositoryRef) {
    return this.#client.getRepository(ref)
  }
  listTree(ref: ForgeRepositoryRef, revision: string, page = 1) {
    return this.#client.listTree(ref, revision, page)
  }
  getFile(
    ref: ForgeRepositoryRef,
    revision: string,
    path: string,
    sizeLimit: number,
  ) {
    return this.#client.getFile(ref, revision, path, sizeLimit)
  }
  getBranches(ref: ForgeRepositoryRef) {
    return this.#client.listBranches(ref)
  }
  getTags(ref: ForgeRepositoryRef) {
    return this.#client.listTags(ref)
  }
  getReleases(ref: ForgeRepositoryRef) {
    return this.#client.listReleases(ref)
  }
  getGovernanceEvidence(ref: ForgeRepositoryRef) {
    return this.#client.getBranchProtections(ref)
  }
  getWorkflowEvidence(ref: ForgeRepositoryRef) {
    return this.#client.getWorkflows(ref)
  }

  async getCapabilities(
    ref: ForgeRepositoryRef,
  ): Promise<Readonly<Record<ForgeCapabilityName, ForgeCapabilityState>>> {
    const checkedAt = this.#now().toISOString()
    const probes: Readonly<
      Partial<Record<ForgeCapabilityName, () => Promise<unknown>>>
    > = {
      repositories: () => this.listRepositories(),
      'repository-metadata': () => this.#client.getRepository(ref),
      branches: () => this.#client.listBranches(ref),
      tags: () => this.#client.listTags(ref),
      releases: () => this.#client.listReleases(ref),
      contents: () => this.#client.getRootContents(ref),
      templates: () => this.#client.getRootContents(ref),
      'branch-protection': () => this.#client.getBranchProtections(ref),
      workflows: () => this.#client.getWorkflows(ref),
      topics: () => this.#client.getTopics(ref),
      languages: () => this.#client.getLanguages(ref),
      permissions: async () =>
        this.#client.getRepositoryPermission(
          ref,
          (this.#identity ?? (await this.#client.getCurrentUser())).login,
        ),
    }
    const entries = await Promise.all(
      capabilityNames.map(async (name) => {
        try {
          await probes[name]!()
          return [name, { status: 'supported', checkedAt }] as const
        } catch (error) {
          return [name, capabilityFromError(error, checkedAt)] as const
        }
      }),
    )
    return Object.fromEntries(entries) as unknown as Readonly<
      Record<ForgeCapabilityName, ForgeCapabilityState>
    >
  }
}
