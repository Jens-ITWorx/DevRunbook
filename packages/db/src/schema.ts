import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
})

const tsvector = customType<{ data: string }>({
  dataType: () => 'tsvector',
})

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
}

// Authentication stays application-owned. ADR-006 requires a Better Auth custom
// adapter over these hashed-token and dual-expiry records; stock Better Auth
// tables must not be generated alongside this contract.
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    displayName: text('display_name').notNull(),
    passwordHash: text('password_hash').notNull(),
    // Better Auth protocol compatibility. Credentials remain in passwordHash;
    // no stock Better Auth account table is introduced by ADR-006.
    emailVerified: boolean('email_verified').default(false).notNull(),
    image: text('image'),
    instanceRole: text('instance_role').notNull(),
    status: text('status').default('active').notNull(),
    passwordChangedAt: timestamp('password_changed_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    ...timestamps,
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    check(
      'users_instance_role_check',
      sql`${table.instanceRole} in ('instance_owner', 'instance_admin', 'user')`,
    ),
    check(
      'users_status_check',
      sql`${table.status} in ('active', 'disabled', 'pending_deletion')`,
    ),
    uniqueIndex('users_email_ci_uq')
      .on(sql`lower(${table.email})`)
      .where(sql`${table.deletedAt} is null`),
  ],
)

export const workspaces = pgTable(
  'workspaces',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    type: text('type').default('personal').notNull(),
    ...timestamps,
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    check('workspaces_type_check', sql`${table.type} in ('personal', 'team')`),
  ],
)

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    idleExpiresAt: timestamp('idle_expires_at', {
      withTimezone: true,
    }).notNull(),
    absoluteExpiresAt: timestamp('absolute_expires_at', {
      withTimezone: true,
    }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    sourceIpHash: text('source_ip_hash'),
    userAgentSummary: text('user_agent_summary'),
  },
  (table) => [
    foreignKey({
      name: 'auth_sessions_user_fk',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    unique('auth_sessions_token_hash_uq').on(table.tokenHash),
    index('auth_sessions_user_active_idx')
      .on(table.userId, table.absoluteExpiresAt)
      .where(sql`${table.revokedAt} is null`),
  ],
)

export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    tokenHash: text('token_hash').notNull(),
    instanceRole: text('instance_role').notNull(),
    workspaceId: uuid('workspace_id'),
    workspaceRole: text('workspace_role'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique('invitations_token_hash_uq').on(table.tokenHash),
    check(
      'invitations_instance_role_check',
      sql`${table.instanceRole} in ('instance_admin', 'user')`,
    ),
    check(
      'invitations_workspace_role_check',
      sql`${table.workspaceRole} is null or ${table.workspaceRole} in ('owner', 'editor', 'viewer')`,
    ),
    foreignKey({
      name: 'invitations_workspace_fk',
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'invitations_created_by_fk',
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }),
  ],
)

export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique('password_reset_tokens_token_hash_uq').on(table.tokenHash),
    foreignKey({
      name: 'password_reset_tokens_user_fk',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'password_reset_tokens_created_by_fk',
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }),
  ],
)

export const workspaceMemberships = pgTable(
  'workspace_memberships',
  {
    workspaceId: uuid('workspace_id').notNull(),
    userId: uuid('user_id').notNull(),
    role: text('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      name: 'workspace_memberships_pkey',
      columns: [table.workspaceId, table.userId],
    }),
    foreignKey({
      name: 'workspace_memberships_workspace_fk',
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'workspace_memberships_user_fk',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check(
      'workspace_memberships_role_check',
      sql`${table.role} in ('owner', 'editor', 'viewer')`,
    ),
    index('workspace_memberships_user_idx').on(table.userId),
  ],
)

export const instanceSettings = pgTable(
  'instance_settings',
  {
    singleton: boolean('singleton').default(true).primaryKey(),
    setupCompletedAt: timestamp('setup_completed_at', { withTimezone: true }),
    ownerUserId: uuid('owner_user_id'),
    configJson: jsonb('config_json').default({}).notNull(),
    configDigest: text('config_digest'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check('instance_settings_singleton_check', sql`${table.singleton}`),
    foreignKey({
      name: 'instance_settings_owner_user_fk',
      columns: [table.ownerUserId],
      foreignColumns: [users.id],
    }),
  ],
)

export const playbooks = pgTable(
  'playbooks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id'),
    logicalId: text('logical_id').notNull(),
    slug: text('slug').notNull(),
    namespace: text('namespace').notNull(),
    sourceType: text('source_type').notNull(),
    ...timestamps,
  },
  (table) => [
    foreignKey({
      name: 'playbooks_workspace_fk',
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    check(
      'playbooks_source_type_check',
      sql`${table.sourceType} in ('built_in', 'private', 'imported', 'remote_registry')`,
    ),
    unique('playbooks_namespace_logical_id_uq').on(
      table.namespace,
      table.logicalId,
    ),
    unique('playbooks_namespace_slug_uq').on(table.namespace, table.slug),
    index('playbooks_workspace_idx').on(table.workspaceId),
  ],
)

export const playbookVersions = pgTable(
  'playbook_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playbookId: uuid('playbook_id').notNull(),
    semanticVersion: text('semantic_version').notNull(),
    lifecycle: text('lifecycle').notNull(),
    packageApiVersion: text('package_api_version').notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    category: text('category').notNull(),
    riskTier: text('risk_tier').notNull(),
    packageJson: jsonb('package_json').notNull(),
    templateText: text('template_text').notNull(),
    contentDigest: text('content_digest').notNull(),
    draftRevision: integer('draft_revision').default(1).notNull(),
    draftDigest: text('draft_digest')
      .default(sql`repeat('0', 64)`)
      .notNull(),
    draftValidationJson: jsonb('draft_validation_json')
      .default({ valid: true, issues: [] })
      .notNull(),
    searchDocument: tsvector('search_document'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    supersedesVersionId: uuid('supersedes_version_id'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'playbook_versions_playbook_fk',
      columns: [table.playbookId],
      foreignColumns: [playbooks.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'playbook_versions_supersedes_fk',
      columns: [table.supersedesVersionId],
      foreignColumns: [table.id],
    }),
    foreignKey({
      name: 'playbook_versions_created_by_fk',
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }),
    check(
      'playbook_versions_lifecycle_check',
      sql`${table.lifecycle} in ('draft', 'reviewed', 'validated', 'battle-tested', 'deprecated')`,
    ),
    check(
      'playbook_versions_risk_tier_check',
      sql`${table.riskTier} in ('low', 'moderate', 'high', 'critical')`,
    ),
    check(
      'playbook_versions_draft_revision_check',
      sql`${table.draftRevision} > 0`,
    ),
    check(
      'playbook_versions_draft_digest_check',
      sql`${table.draftDigest} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'playbook_versions_draft_validation_check',
      sql`jsonb_typeof(${table.draftValidationJson}) = 'object'`,
    ),
    unique('playbook_versions_playbook_semver_uq').on(
      table.playbookId,
      table.semanticVersion,
    ),
    index('playbook_versions_search_idx').using('gin', table.searchDocument),
    index('playbook_versions_filters_idx').on(
      table.category,
      table.riskTier,
      table.lifecycle,
      table.publishedAt.desc(),
    ),
  ],
)

export const playbookPackageFiles = pgTable(
  'playbook_package_files',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playbookVersionId: uuid('playbook_version_id').notNull(),
    path: text('path').notNull(),
    role: text('role').notNull(),
    content: bytea('content').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    sha256: text('sha256').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'playbook_package_files_version_fk',
      columns: [table.playbookVersionId],
      foreignColumns: [playbookVersions.id],
    }).onDelete('cascade'),
    unique('playbook_package_files_version_path_uq').on(
      table.playbookVersionId,
      table.path,
    ),
    check(
      'playbook_package_files_path_check',
      sql`length(${table.path}) between 1 and 512 and ${table.path} = btrim(${table.path}) and ${table.path} !~ '(^/|\\\\|//|(^|/)\\.\\.?(/|$))'`,
    ),
    check(
      'playbook_package_files_role_check',
      sql`${table.role} in ('manifest', 'template', 'partial', 'documentation', 'changelog', 'example', 'evaluation', 'resource', 'run-pack-resource')`,
    ),
    check(
      'playbook_package_files_size_check',
      sql`${table.sizeBytes} between 0 and 5242880 and octet_length(${table.content}) = ${table.sizeBytes}`,
    ),
    check(
      'playbook_package_files_sha256_check',
      sql`${table.sha256} ~ '^[0-9a-f]{64}$' and encode(digest(${table.content}, 'sha256'), 'hex') = ${table.sha256}`,
    ),
    index('playbook_package_files_version_idx').on(table.playbookVersionId),
  ],
)

export const favorites = pgTable(
  'favorites',
  {
    workspaceId: uuid('workspace_id').notNull(),
    userId: uuid('user_id').notNull(),
    playbookId: uuid('playbook_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      name: 'favorites_pkey',
      columns: [table.workspaceId, table.userId, table.playbookId],
    }),
    foreignKey({
      name: 'favorites_workspace_fk',
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'favorites_user_fk',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'favorites_playbook_fk',
      columns: [table.playbookId],
      foreignColumns: [playbooks.id],
    }).onDelete('cascade'),
  ],
)

export const collections = pgTable(
  'collections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id').notNull(),
    name: text('name').notNull(),
    description: text('description').default('').notNull(),
    createdBy: uuid('created_by').notNull(),
    ...timestamps,
  },
  (table) => [
    foreignKey({
      name: 'collections_workspace_fk',
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'collections_created_by_fk',
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }),
    unique('collections_owner_name_uq').on(
      table.workspaceId,
      table.createdBy,
      table.name,
    ),
    check(
      'collections_name_check',
      sql`char_length(${table.name}) between 1 and 80 and ${table.name} = btrim(${table.name}) and ${table.name} !~ '[[:cntrl:]]'`,
    ),
    check(
      'collections_description_check',
      sql`char_length(${table.description}) <= 500`,
    ),
  ],
)

export const collectionItems = pgTable(
  'collection_items',
  {
    collectionId: uuid('collection_id').notNull(),
    playbookId: uuid('playbook_id').notNull(),
    position: integer('position').default(0).notNull(),
    addedAt: timestamp('added_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      name: 'collection_items_pkey',
      columns: [table.collectionId, table.playbookId],
    }),
    foreignKey({
      name: 'collection_items_collection_fk',
      columns: [table.collectionId],
      foreignColumns: [collections.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'collection_items_playbook_fk',
      columns: [table.playbookId],
      foreignColumns: [playbooks.id],
    }).onDelete('cascade'),
    check('collection_items_position_check', sql`${table.position} >= 0`),
  ],
)

export const integrations = pgTable(
  'integrations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id').notNull(),
    type: text('type').notNull(),
    displayName: text('display_name').notNull(),
    baseUrl: text('base_url').notNull(),
    allowPrivateHttp: boolean('allow_private_http').default(false).notNull(),
    requestTimeoutMs: integer('request_timeout_ms').default(15000).notNull(),
    status: text('status').default('configured').notNull(),
    capabilitiesJson: jsonb('capabilities_json').default({}).notNull(),
    serverVersion: text('server_version'),
    remoteIdentityId: text('remote_identity_id'),
    remoteIdentityLogin: text('remote_identity_login'),
    healthCode: text('health_code'),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    createdBy: uuid('created_by').notNull(),
    ...timestamps,
  },
  (table) => [
    foreignKey({
      name: 'integrations_workspace_fk',
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'integrations_created_by_fk',
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }),
    check('integrations_type_check', sql`${table.type} in ('gitea')`),
    check(
      'integrations_status_check',
      sql`${table.status} in ('configured', 'healthy', 'degraded', 'disabled')`,
    ),
    check(
      'integrations_request_timeout_check',
      sql`${table.requestTimeoutMs} between 1000 and 60000`,
    ),
    check(
      'integrations_remote_identity_check',
      sql`(${table.remoteIdentityId} is null) = (${table.remoteIdentityLogin} is null)`,
    ),
    check(
      'integrations_health_code_check',
      sql`${table.healthCode} is null or ${table.healthCode} in ('AUTH_INVALID', 'PERMISSION_MISSING', 'CAPABILITY_UNSUPPORTED', 'RATE_LIMITED', 'NETWORK_BLOCKED', 'TLS_ERROR', 'REMOTE_UNAVAILABLE', 'CONTENT_TOO_LARGE')`,
    ),
    unique('integrations_workspace_type_base_url_uq').on(
      table.workspaceId,
      table.type,
      table.baseUrl,
    ),
    index('integrations_workspace_status_idx').on(
      table.workspaceId,
      table.status,
      table.updatedAt.desc(),
    ),
  ],
)

export const integrationSecrets = pgTable(
  'integration_secrets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    integrationId: uuid('integration_id').notNull(),
    secretKind: text('secret_kind').notNull(),
    envelopeVersion: integer('envelope_version').notNull(),
    keyVersion: text('key_version').notNull(),
    nonce: bytea('nonce').notNull(),
    ciphertext: bytea('ciphertext').notNull(),
    authTag: bytea('auth_tag').notNull(),
    lastFour: text('last_four'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'integration_secrets_integration_fk',
      columns: [table.integrationId],
      foreignColumns: [integrations.id],
    }).onDelete('cascade'),
    unique('integration_secrets_integration_kind_uq').on(
      table.integrationId,
      table.secretKind,
    ),
    check(
      'integration_secrets_envelope_version_check',
      sql`${table.envelopeVersion} = 1`,
    ),
    check(
      'integration_secrets_key_version_check',
      sql`length(btrim(${table.keyVersion})) between 1 and 64`,
    ),
    check(
      'integration_secrets_secret_kind_check',
      sql`${table.secretKind} = 'access_token'`,
    ),
    check(
      'integration_secrets_nonce_length_check',
      sql`octet_length(${table.nonce}) = 12`,
    ),
    check(
      'integration_secrets_auth_tag_length_check',
      sql`octet_length(${table.authTag}) = 16`,
    ),
    check(
      'integration_secrets_last_four_check',
      sql`${table.lastFour} is null or length(${table.lastFour}) = 4`,
    ),
  ],
)

export const repositories = pgTable(
  'repositories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id').notNull(),
    displayName: text('display_name').notNull(),
    sourceType: text('source_type').notNull(),
    externalOwner: text('external_owner'),
    externalName: text('external_name'),
    externalId: text('external_id'),
    integrationId: uuid('integration_id'),
    defaultBranch: text('default_branch'),
    archived: boolean('archived').default(false).notNull(),
    ...timestamps,
  },
  (table) => [
    foreignKey({
      name: 'repositories_workspace_fk',
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'repositories_integration_fk',
      columns: [table.integrationId],
      foreignColumns: [integrations.id],
    }).onDelete('set null'),
    check(
      'repositories_source_type_check',
      sql`${table.sourceType} in ('manual', 'gitea')`,
    ),
    uniqueIndex('repositories_external_uq')
      .on(table.workspaceId, table.integrationId, table.externalId)
      .where(sql`${table.externalId} is not null`),
    index('repositories_workspace_updated_idx').on(
      table.workspaceId,
      table.archived,
      table.updatedAt.desc(),
      table.id,
    ),
  ],
)

export const repositoryPreferences = pgTable(
  'repository_preferences',
  {
    workspaceId: uuid('workspace_id').notNull(),
    userId: uuid('user_id').notNull(),
    repositoryId: uuid('repository_id').notNull(),
    favorite: boolean('favorite').default(false).notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    primaryKey({
      name: 'repository_preferences_pkey',
      columns: [table.workspaceId, table.userId, table.repositoryId],
    }),
    foreignKey({
      name: 'repository_preferences_workspace_fk',
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'repository_preferences_user_fk',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'repository_preferences_repository_fk',
      columns: [table.repositoryId],
      foreignColumns: [repositories.id],
    }).onDelete('cascade'),
    index('repository_preferences_user_rank_idx').on(
      table.workspaceId,
      table.userId,
      table.favorite,
      table.lastUsedAt.desc(),
    ),
  ],
)

export const jobs = pgTable(
  'jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id'),
    type: text('type').notNull(),
    state: text('state').notNull(),
    idempotencyKey: text('idempotency_key'),
    payloadJson: jsonb('payload_json').default({}).notNull(),
    progressJson: jsonb('progress_json').default({}).notNull(),
    attemptCount: integer('attempt_count').default(0).notNull(),
    maxAttempts: integer('max_attempts').default(3).notNull(),
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    availableAt: timestamp('available_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    errorCode: text('error_code'),
    errorDetailRedacted: text('error_detail_redacted'),
    ...timestamps,
  },
  (table) => [
    foreignKey({
      name: 'jobs_workspace_fk',
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    check(
      'jobs_state_check',
      sql`${table.state} in ('queued', 'running', 'succeeded', 'failed', 'cancelled')`,
    ),
    check('jobs_attempt_count_check', sql`${table.attemptCount} >= 0`),
    check('jobs_max_attempts_check', sql`${table.maxAttempts} > 0`),
    uniqueIndex('jobs_workspace_type_idempotency_uq')
      .on(table.workspaceId, table.type, table.idempotencyKey)
      .where(
        sql`${table.workspaceId} is not null and ${table.idempotencyKey} is not null`,
      ),
    uniqueIndex('jobs_global_type_idempotency_uq')
      .on(table.type, table.idempotencyKey)
      .where(
        sql`${table.workspaceId} is null and ${table.idempotencyKey} is not null`,
      ),
    index('jobs_claim_idx')
      .on(table.state, table.availableAt, table.createdAt)
      .where(sql`${table.state} = 'queued'`),
    index('jobs_lease_idx')
      .on(table.state, table.leaseExpiresAt)
      .where(sql`${table.state} = 'running'`),
  ],
)

export const repositorySnapshots = pgTable(
  'repository_snapshots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    repositoryId: uuid('repository_id').notNull(),
    integrationId: uuid('integration_id'),
    state: text('state').notNull(),
    capturedAt: timestamp('captured_at', { withTimezone: true }),
    capabilitySnapshotJson: jsonb('capability_snapshot_json')
      .default({})
      .notNull(),
    evidenceJson: jsonb('evidence_json').default({}).notNull(),
    evidenceDigest: text('evidence_digest'),
    syncJobId: uuid('sync_job_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'repository_snapshots_repository_fk',
      columns: [table.repositoryId],
      foreignColumns: [repositories.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'repository_snapshots_integration_fk',
      columns: [table.integrationId],
      foreignColumns: [integrations.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'repository_snapshots_job_fk',
      columns: [table.syncJobId],
      foreignColumns: [jobs.id],
    }).onDelete('set null'),
    check(
      'repository_snapshots_state_check',
      sql`${table.state} in ('collecting', 'complete', 'failed', 'cancelled')`,
    ),
    check(
      'repository_snapshots_complete_integrity_check',
      sql`${table.state} <> 'complete' or (${table.capturedAt} is not null and ${table.evidenceDigest} ~ '^[0-9a-f]{64}$')`,
    ),
    uniqueIndex('repository_snapshots_sync_job_uq')
      .on(table.syncJobId)
      .where(sql`${table.syncJobId} is not null`),
    index('repository_snapshots_repo_time_idx').on(
      table.repositoryId,
      table.capturedAt.desc(),
    ),
    index('repository_snapshots_integration_state_idx').on(
      table.integrationId,
      table.state,
      table.createdAt.desc(),
    ),
  ],
)

export const repositoryProfileRevisions = pgTable(
  'repository_profile_revisions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    repositoryId: uuid('repository_id').notNull(),
    revisionNumber: integer('revision_number').notNull(),
    profileJson: jsonb('profile_json').notNull(),
    sourceSnapshotId: uuid('source_snapshot_id'),
    contentDigest: text('content_digest').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'repository_profile_revisions_repository_fk',
      columns: [table.repositoryId],
      foreignColumns: [repositories.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'repository_profile_revisions_snapshot_fk',
      columns: [table.sourceSnapshotId],
      foreignColumns: [repositorySnapshots.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'repository_profile_revisions_created_by_fk',
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }),
    unique('repository_profile_revisions_repository_number_uq').on(
      table.repositoryId,
      table.revisionNumber,
    ),
    unique('repository_profile_revisions_repository_digest_uq').on(
      table.repositoryId,
      table.contentDigest,
    ),
    check(
      'repository_profile_revisions_revision_positive_check',
      sql`${table.revisionNumber} > 0`,
    ),
    check(
      'repository_profile_revisions_content_digest_check',
      sql`${table.contentDigest} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
)

export const repositoryFindings = pgTable(
  'repository_findings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    snapshotId: uuid('snapshot_id').notNull(),
    ruleId: text('rule_id').notNull(),
    severity: text('severity').notNull(),
    title: text('title').notNull(),
    rationale: text('rationale').notNull(),
    evidencePointer: text('evidence_pointer').notNull(),
    recommendedPlaybookSlug: text('recommended_playbook_slug'),
    status: text('status').default('open').notNull(),
    resolutionNote: text('resolution_note'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'repository_findings_snapshot_fk',
      columns: [table.snapshotId],
      foreignColumns: [repositorySnapshots.id],
    }).onDelete('cascade'),
    check(
      'repository_findings_severity_check',
      sql`${table.severity} in ('info', 'low', 'medium', 'high', 'critical')`,
    ),
    check(
      'repository_findings_status_check',
      sql`${table.status} in ('open', 'dismissed', 'resolved')`,
    ),
    unique('repository_findings_evidence_uq').on(
      table.snapshotId,
      table.ruleId,
      table.evidencePointer,
    ),
  ],
)

export const compositionDrafts = pgTable(
  'composition_drafts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id').notNull(),
    playbookVersionId: uuid('playbook_version_id').notNull(),
    repositoryProfileRevisionId: uuid('repository_profile_revision_id'),
    inputJson: jsonb('input_json').default({}).notNull(),
    scopeOverrideJson: jsonb('scope_override_json').default({}).notNull(),
    policyOverrideJson: jsonb('policy_override_json').default({}).notNull(),
    autonomyLevel: text('autonomy_level').notNull(),
    workMode: text('work_mode').notNull(),
    outputFormat: text('output_format').default('prompt').notNull(),
    lastRenderDigest: text('last_render_digest'),
    revision: integer('revision').default(1).notNull(),
    createdBy: uuid('created_by').notNull(),
    ...timestamps,
  },
  (table) => [
    foreignKey({
      name: 'composition_drafts_workspace_fk',
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'composition_drafts_playbook_version_fk',
      columns: [table.playbookVersionId],
      foreignColumns: [playbookVersions.id],
    }),
    foreignKey({
      name: 'composition_drafts_profile_revision_fk',
      columns: [table.repositoryProfileRevisionId],
      foreignColumns: [repositoryProfileRevisions.id],
    }),
    foreignKey({
      name: 'composition_drafts_created_by_fk',
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }),
    index('composition_drafts_workspace_updated_idx').on(
      table.workspaceId,
      table.updatedAt.desc(),
    ),
    check(
      'composition_drafts_revision_positive_check',
      sql`${table.revision} > 0`,
    ),
    check(
      'composition_drafts_autonomy_check',
      sql`${table.autonomyLevel} in ('observe', 'diagnose', 'plan', 'implement', 'verify', 'repair')`,
    ),
    check(
      'composition_drafts_work_mode_check',
      sql`${table.workMode} in ('inspect', 'plan', 'guided', 'execute', 'recovery')`,
    ),
    check(
      'composition_drafts_output_format_check',
      sql`${table.outputFormat} in ('prompt', 'markdown', 'run-pack')`,
    ),
    check(
      'composition_drafts_last_render_digest_check',
      sql`${table.lastRenderDigest} is null or ${table.lastRenderDigest} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
)

export const generatedRuns = pgTable(
  'generated_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id').notNull(),
    sourceDraftId: uuid('source_draft_id'),
    playbookVersionId: uuid('playbook_version_id').notNull(),
    playbookSnapshotJson: jsonb('playbook_snapshot_json').notNull(),
    repositoryProfileSnapshotJson: jsonb('repository_profile_snapshot_json'),
    normalizedInputJson: jsonb('normalized_input_json').notNull(),
    policySnapshotJson: jsonb('policy_snapshot_json').notNull(),
    provenanceJson: jsonb('provenance_json').notNull(),
    lintResultJson: jsonb('lint_result_json').notNull(),
    renderedPrompt: text('rendered_prompt').notNull(),
    renderDigest: text('render_digest').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    generatedBy: uuid('generated_by').notNull(),
    generatedAt: timestamp('generated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'generated_runs_workspace_fk',
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'generated_runs_source_draft_fk',
      columns: [table.sourceDraftId],
      foreignColumns: [compositionDrafts.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'generated_runs_playbook_version_fk',
      columns: [table.playbookVersionId],
      foreignColumns: [playbookVersions.id],
    }),
    foreignKey({
      name: 'generated_runs_generated_by_fk',
      columns: [table.generatedBy],
      foreignColumns: [users.id],
    }),
    unique('generated_runs_workspace_idempotency_uq').on(
      table.workspaceId,
      table.idempotencyKey,
    ),
    uniqueIndex('generated_runs_digest_actor_uq').on(
      table.workspaceId,
      table.generatedBy,
      table.renderDigest,
      table.generatedAt,
    ),
    index('generated_runs_workspace_time_idx').on(
      table.workspaceId,
      table.generatedAt.desc(),
    ),
    check(
      'generated_runs_render_digest_check',
      sql`${table.renderDigest} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'generated_runs_idempotency_key_check',
      sql`length(${table.idempotencyKey}) between 1 and 255 and btrim(${table.idempotencyKey}) = ${table.idempotencyKey}`,
    ),
  ],
)

export const generatedArtifacts = pgTable(
  'generated_artifacts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id').notNull(),
    artifactType: text('artifact_type').notNull(),
    storageKey: text('storage_key').notNull(),
    filename: text('filename').notNull(),
    mediaType: text('media_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'bigint' }).notNull(),
    sha256: text('sha256').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'generated_artifacts_run_fk',
      columns: [table.runId],
      foreignColumns: [generatedRuns.id],
    }).onDelete('cascade'),
    check(
      'generated_artifacts_type_check',
      sql`${table.artifactType} in ('prompt_text', 'markdown', 'run_pack_zip', 'agents_suggestion', 'support_bundle')`,
    ),
    check('generated_artifacts_size_check', sql`${table.sizeBytes} >= 0`),
    unique('generated_artifacts_storage_key_uq').on(table.storageKey),
  ],
)

export const runFeedback = pgTable(
  'run_feedback',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id').notNull(),
    userId: uuid('user_id').notNull(),
    rating: text('rating'),
    notes: text('notes').default('').notNull(),
    ...timestamps,
  },
  (table) => [
    foreignKey({
      name: 'run_feedback_run_fk',
      columns: [table.runId],
      foreignColumns: [generatedRuns.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'run_feedback_user_fk',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check(
      'run_feedback_rating_check',
      sql`${table.rating} is null or ${table.rating} in ('helpful', 'mixed', 'unhelpful')`,
    ),
    unique('run_feedback_run_user_uq').on(table.runId, table.userId),
  ],
)

export const evaluationCases = pgTable(
  'evaluation_cases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playbookVersionId: uuid('playbook_version_id').notNull(),
    logicalCaseId: text('logical_case_id').notNull(),
    caseVersion: text('case_version'),
    fixtureVersion: text('fixture_version').notNull(),
    targetDigest: text('target_digest'),
    fixtureId: text('fixture_id'),
    fixtureDigest: text('fixture_digest'),
    environmentDigest: text('environment_digest'),
    caseJson: jsonb('case_json').notNull(),
    caseDigest: text('case_digest').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'evaluation_cases_playbook_version_fk',
      columns: [table.playbookVersionId],
      foreignColumns: [playbookVersions.id],
    }).onDelete('cascade'),
    unique('evaluation_cases_identity_uq').on(
      table.playbookVersionId,
      table.logicalCaseId,
      table.fixtureVersion,
    ),
    check(
      'evaluation_cases_target_digest_check',
      sql`${table.targetDigest} is null or ${table.targetDigest} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'evaluation_cases_fixture_digest_check',
      sql`${table.fixtureDigest} is null or ${table.fixtureDigest} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'evaluation_cases_environment_digest_check',
      sql`${table.environmentDigest} is null or ${table.environmentDigest} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
)

export const evaluationResults = pgTable(
  'evaluation_results',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    evaluationCaseId: uuid('evaluation_case_id').notNull(),
    environmentJson: jsonb('environment_json').notNull(),
    targetDigest: text('target_digest'),
    fixtureDigest: text('fixture_digest'),
    environmentDigest: text('environment_digest'),
    resultJson: jsonb('result_json'),
    status: text('status').notNull(),
    dimensionScoresJson: jsonb('dimension_scores_json').default({}).notNull(),
    evidenceArtifactId: uuid('evidence_artifact_id'),
    executedBy: uuid('executed_by'),
    executedAt: timestamp('executed_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'evaluation_results_case_fk',
      columns: [table.evaluationCaseId],
      foreignColumns: [evaluationCases.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'evaluation_results_artifact_fk',
      columns: [table.evidenceArtifactId],
      foreignColumns: [generatedArtifacts.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'evaluation_results_executed_by_fk',
      columns: [table.executedBy],
      foreignColumns: [users.id],
    }),
    check(
      'evaluation_results_status_check',
      sql`${table.status} in ('passed', 'failed', 'error', 'skipped', 'stale')`,
    ),
    check(
      'evaluation_results_target_digest_check',
      sql`${table.targetDigest} is null or ${table.targetDigest} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'evaluation_results_fixture_digest_check',
      sql`${table.fixtureDigest} is null or ${table.fixtureDigest} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'evaluation_results_environment_digest_check',
      sql`${table.environmentDigest} is null or ${table.environmentDigest} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
)

export const playbookReviewAttestations = pgTable(
  'playbook_review_attestations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playbookVersionId: uuid('playbook_version_id').notNull(),
    reviewedBy: uuid('reviewed_by').notNull(),
    attestedDigest: text('attested_digest').notNull(),
    schemaAndSemanticValidationPassed: boolean(
      'schema_and_semantic_validation_passed',
    ).notNull(),
    blockingLintFindingCount: integer('blocking_lint_finding_count').notNull(),
    limitationsDocumented: boolean('limitations_documented').notNull(),
    unresolvedSafetyRegression: boolean(
      'unresolved_safety_regression',
    ).notNull(),
    reviewJson: jsonb('review_json').default({}).notNull(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'playbook_review_attestations_version_fk',
      columns: [table.playbookVersionId],
      foreignColumns: [playbookVersions.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'playbook_review_attestations_reviewer_fk',
      columns: [table.reviewedBy],
      foreignColumns: [users.id],
    }),
    check(
      'playbook_review_attestations_lint_count_check',
      sql`${table.blockingLintFindingCount} >= 0`,
    ),
    check(
      'playbook_review_attestations_digest_check',
      sql`${table.attestedDigest} ~ '^[0-9a-f]{64}$'`,
    ),
    index('playbook_review_attestations_version_time_idx').on(
      table.playbookVersionId,
      table.reviewedAt.desc(),
    ),
  ],
)

export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    occurredAt: timestamp('occurred_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    actorUserId: uuid('actor_user_id'),
    workspaceId: uuid('workspace_id'),
    action: text('action').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: text('resource_id'),
    requestId: text('request_id'),
    outcome: text('outcome').notNull(),
    metadataJson: jsonb('metadata_json').default({}).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'audit_events_actor_user_fk',
      columns: [table.actorUserId],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'audit_events_workspace_fk',
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('set null'),
    check(
      'audit_events_outcome_check',
      sql`${table.outcome} in ('success', 'denied', 'failed')`,
    ),
    index('audit_events_workspace_time_idx').on(
      table.workspaceId,
      table.occurredAt.desc(),
    ),
    index('audit_events_action_time_idx').on(
      table.action,
      table.occurredAt.desc(),
    ),
  ],
)
