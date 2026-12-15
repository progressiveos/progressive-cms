# Operations

Contract owner: Core operations and deployment scripts.

## Source offer

For a modified build, publish its [Corresponding Source](licensing.md#offering-the-right-source) on a free HTTPS download server reachable by all network users of the program. Set `PCMS_SOURCE_OFFER_FILE` in the Web environment to an absolute path to an operator-controlled JSON file outside the web root. The file is separate from the application configuration. Replace all placeholders before use.

```json
{
  "core": {
    "releaseId": "<running release ID>",
    "commit": "<running Core commit>",
    "url": "https://sources.example.org/builds/core.zip"
  },
  "extensions": [
    {
      "id": "progressive.shop",
      "version": "<installed version>",
      "digest": "<verified package digest>",
      "commit": "<descriptor.source.commit>",
      "content_sha256": "<descriptor.source.content_sha256>",
      "url": "https://sources.example.org/builds/shop.zip"
    }
  ]
}
```

Use the running release manifest for Core. For an independent extension, match the active signed package digest to the installed version and read the source fields from its verified descriptor. A ZIP checksum and a package digest identify different things. Use an empty `extensions` array when no independent components are offered separately. A joint archive can supply both components if the contents match both identities. Keep download locations immutable and free of tokens.

Restart Web after changing the file. Open `GET /.well-known/pcms-source` as an ordinary user, check the release identity and download the offered source. Verify discovery on public pages and in Admin, and inspect the HTTP `Link` header for API and MCP responses. If a proxy or custom client hides the offer, expose it to the affected users. Verify access and archive contents again after upgrades and rollbacks. The Registry is not required.

## Payment provider credentials and upgrade recovery

For each connection, use **Payments → Providers** to save provider settings and credentials, run the local readiness check, register the displayed callback URL in the provider cabinet, and then enable it. The check does not contact the provider. Keep each merchant and environment in its own connection. Connections with payment history cannot be redirected to a different endpoint or merchant identity.

An upgrade imports credentials from legacy process-secret references into the encrypted per-connection store. Resolve any missing reference reported by the target release's preflight before completing the upgrade. The target release also provides `cms payments credentials status --json` to inventory references and `cms payments credentials import --json` as an idempotent operator recovery path after restoring a missing secret or saving the credential in Admin. These commands report names and presence, never credential values. Remove an old process secret only after checking that no other service uses it.

After a successful import, the previous release cannot read the new credential store. A rollback across that point requires the matching backup restore procedure under the release's rollback policy; switching the release pointer alone is not sufficient. Resolve an unresolved import before completing the upgrade, and verify the connection's readiness and callback configuration afterward. See [Payments](payments.md) and [configuration](configuration-reference.md#payment-provider-credential-encryption).

## Creator credentials

After creating the initial human OWNER, use `cms token bootstrap --json` to issue the fixed operational `Site-Creator` credential. Use `--rotate` to replace it and optionally `--ttl-hours 1..8760` to set its lifetime. Bootstrap is idempotent; the credential is shown once and installation stores it in `/root/agent-bootstrap.json` mode `0600`. Securely transfer it, then remove the bootstrap file. The fixed profile excludes access management and reserved PII, refund, privacy and Skills permissions.

Once a trusted independent `progressive.shop` install is enabled, the primary creator can request its separate service account:

```sh
cms extensions creator-token progressive.shop --site example --environment production --yes --json
```

The CLI calls `POST /api/v1/extensions/progressive.shop/creator-token` with `site_key`, `environment` and optional `rotate`. The response is `no-store`; a repeated request does not return the secret again. Core derives Shop permissions from the trusted installed manifest and combines them with the fixed operational Core profile. It clamps target and lifetime to the parent credential, accepts no caller-supplied scope/account name, and the child cannot delegate. Parent revoke, expiry or rotation invalidates child credentials. Disabling Shop removes its handlers and Shop access but does not revoke the child's separately granted Core permissions. Do not place credentials in command history, logs or URLs.

Check `cms doctor`, `cms info` and service logs before changing configuration in an authorized installed-operator context. Remote clients can check `/health/live` (process liveness), `/health/ready` (dependency readiness: 200 ready or 503 not_ready) and scoped `/api/v1/system/status`; public health bodies intentionally contain no secret/configuration diagnostics. Distinguish Web, Worker, database, proxy, outbox and provider failures. Keep secrets and access tokens out of diagnostic exports.

The standard deployment includes backup and restore scripts. A backup set contains a database dump, media and configuration/release metadata with checksums; secret values are a separate recovery responsibility. Private backup sets and manifests are never public documentation assets. Restore rehearsals use disposable targets and must verify database/media consistency.

Upgrade through the supported update workflow and approved artifact. Preflight, backup, migration, service restart and doctor are distinct gates. A database-incompatible rollback may require restoring the corresponding backup; switching a symlink alone is not sufficient.

Troubleshooting: check proxy trust for `API_ORIGIN_MISMATCH`, actor scopes for authorization failures, generation conflicts for stale edits, and Worker/index status for missing search results. Candidate install/backup/restore acceptance remains pending.

## TLS, reverse proxy and public security contact

Terminate trusted TLS at the public edge and redirect HTTP to HTTPS there. Forward the original scheme to Web, but set or overwrite forwarded headers at the proxy; never let a client supply trusted `X-Forwarded-*` values. Configure `http.trustedProxies` with only the actual proxy peer IP addresses or CIDRs. An incorrect trust list can affect scheme, client IP, origin checks and secure cookies.

Add HSTS at the HTTPS edge after confirming HTTPS works for the site. Start with an appropriate `max-age`; add `includeSubDomains` only after every subdomain supports HTTPS. HSTS does not protect the first HTTP request. Ensure edge-generated redirects use HTTPS and preserve the intended host and path.

The Web process also applies `http.apiRateLimitPerMinute` to `/api/v1/*` (default 1200/minute per client IP and process); a rejected request has `API_RATE_LIMITED` and `Retry-After`. Search and collection routes have additional smaller buckets. Configure the global value and see each route's response headers in the [rate-limit reference](configuration-reference.md#api-rate-limiting).

To publish the site owner's vulnerability contact, configure optional `http.securityTxt` and keep its expiry current. Core registers `/.well-known/security.txt` and `/security.txt` only when configured and serves them only over HTTPS; a missing configuration, HTTP request or expired contact yields 404. Keep the well-known path routed to Web. See [Configuration reference](configuration-reference.md#optional-public-security-contact) for the accepted fields.

Unknown public page paths use the request's `Accept` header: HTML-capable requests, including `*/*`, receive the themed 404 page; JSON requests receive a compact JSON 404; other explicitly non-HTML requests receive plain text. These responses set `Vary: Accept` so a cache does not reuse one representation for another client. This rule applies to unresolved public pages, not every API or endpoint 404.

## Recover access after an authenticator reset

Configure `auth.mfa.totpEncryptionKeySecretRef` through [the deployment secret store](configuration-reference.md#authenticator-policy). Newly required users, including the first OWNER, can set up an authenticator immediately after their first password or Progressive ID sign-in. Their session stays limited until they confirm the setup code. Keep the configured encryption key with the deployment's protected recovery material.

When a user loses their authenticator, an authorized Admin operator can reset that user's factor under **Users & Access → Users**. A host operator can also reset it using the local CLI, including when the only OWNER has lost access.

```sh
cms user mfa reset <user-id> --reason authenticator_lost
```

The reset disables the old factor and revokes the user's CMS sessions. The user signs in afresh and sets up a new authenticator. A required policy sends them directly to setup. Under `OPTIONAL`, they can open **Account → Set up authenticator** after sign-in. Delete the old entry from the authenticator app after the new setup succeeds.

## Backup, restore and upgrade procedure boundaries

The standard install supplies backup-site.sh and restore-site.sh as operator tools. The backup contains database/media and secret-free configuration/release metadata with per-file checksums; retain actual secret material through the separately protected recovery process. Backup sets and manifests are private operator data and never belong in the public documentation folder.

With authorized host access, use `systemctl start progressive-cms-backup.service`; the unit runs as `progressive-cms` with its sandbox and serializes backup runs. On the updated script, an argument-free root invocation delegates to that unit before reading secrets or writing files. Root arguments are rejected with `BACKUP_UNIT_ARGUMENTS_UNSUPPORTED`; a systemd invocation running as root is rejected with `BACKUP_SERVICE_USER_INVALID` rather than recursing. Correct the unit's `User=progressive-cms` setting instead of bypassing the guard. Do not run older, unguarded scripts directly as root: root-owned backup sets can break service-user retention.

Rehearse restore into a fresh disposable database and scratch media root using the restore script's explicit backup/host/db/user/media options. Verify checksums, migration ledger compatibility, restored media, service configuration and a usable application. Restoring a dump is not production acceptance; do not target the live database as a documentation test.

During an update, backup creation, the backup unit and checksum verification remain required gates. If a new verified backup is complete but pruning older sets fails, the update may continue with `BACKUP_RETENTION_FAILED`; the warning is saved in `validation_summary.backup_warnings`, returned as an array in `update.backup_warnings` in the apply result and `GET /api/v1/registry/update-status`, and shown in Admin → Updates. An empty array means no known warning. Do not treat this warning as permission to delete old backups or relax their permissions. An older pinned backup script can still block before an installer runs; it cannot repair itself retroactively, so that legacy state requires an authorized host operator. The updated installer refreshes the pinned script atomically before activating its release. Do not bypass BackupGate or assume an API-only retry can fix an old script.

For upgrades, use approved release metadata through the supported updater: preflight → backup → install/migrate → restart → doctor → public/Admin verification. Read rollback policy: rollback_safe can permit switching to a prior immutable release, while restore_required needs the corresponding database recovery plan. A content revision rollback is unrelated. Keep Web/Worker logs and request ids without credentials.

For an update applied from the running Web process, the updater activates the release, applies migrations and restarts Worker first. Postflight waits for the new Worker heartbeat and verifies the migration state. After leaving maintenance, the updater commits the successful history entry and the pending Web boot together. Only then does it schedule Web to restart. The new Web process confirms the handoff when it boots the expected release. An update response can arrive before this restart. Check the reported version, readiness and Worker heartbeat before treating the installation as complete. If Web does not return on the expected version, inspect update history and service logs, including `update.web_restart_failed` and `update.lease.boot_confirmation_failed`, before retrying.

The OIDC and assignment migrations add session and identity records. If a previous installation already has assignment projections without an application or assignment UUID, review them before enabling the new connector. The new connector rejects attempts to attach those rows to a new assignment implicitly. See [Progressive ID](progressive-id.md).

Release ZIPs use explicit Unix modes: regular files `0644`, executables `0755`, and directories `0755`. The final ZIP gate rejects incomplete permission inventories and noncanonical modes; do not chmod or repack a rejected artifact. The installer normalizes the installed immutable tree to `root:<service-user>` with directories/executables `0750` and regular files `0640`, then checks required runtime files and the full tree as the actual service user before switching `current`. If this access check fails, the new release is not activated and `current` stays unchanged.

If deployment verification fails after activation but before database migrations, the existing privileged recovery path can restore the previous release only after its root-owned receipt matches the request and `current` still points to the failed target. A mismatch fails closed. This bounded recovery does not reverse database migrations and is not a general binary rollback: after migrations begin, follow the release's `rollback_safe`/`restore_required` policy and the corresponding database/media backup plan. Do not switch `current` manually.

The `0016_payment_refund_receipts` migration adds encrypted fiscal snapshots and stores refund allocations as minor-unit amounts per original line. It does not backfill historical receipts or allocations. Keep the runtime-secrets encryption key available to the updated deployment and retain it with protected recovery material. For missing snapshots or inconsistent history, follow the [historical payment limits](payments.md#rest-examples-and-earlier-payments).

## Worker job history

At startup and every ten minutes, the Worker deletes up to 2,000 successful runs older than seven days for `notifications.dispatch`, `payments.inbound.recover` and `payments.refund.reconcile`. The cleanup matches the built-in scheduler's origin, empty payload and UTC minute key. Active jobs, failed jobs and other job types keep their history.

PostgreSQL autovacuum makes the deleted rows' space available for reuse. The database file may keep its previous size. The Worker logs removals as `worker.jobs.retention` and reports failed batches as `worker.jobs.retention_failed`.

## Runtime version ordering

Registry updates (`POST /api/v1/registry/apply-update`) and manual release ZIP uploads (`POST /api/v1/registry/release-upload`) compare the candidate's full SemVer against the running runtime, including prerelease precedence. Only a strictly newer version is accepted; the same or an older version returns `UPDATE_NOT_AN_UPGRADE` with HTTP 409. A prerelease may update to a higher prerelease of the same version tuple; stable `1.0.0` cannot be downgraded to any `1.0.0-rc.N`.

Core reads the runtime version from its active composition; it does not infer it from a release id. If that identity is unavailable, invalid or the placeholder `0.0.0`, update requests and `GET /api/v1/registry/update-status` fail with `UPDATE_RUNTIME_VERSION_INVALID` and HTTP 409. A valid response retains `current_version` and the latest update record, or `null` if none exists; a record includes status and from/to versions. `GET /api/v1/registry/update-status` and `GET /api/v1/system/status` also return a `deployment` object. When an asynchronous apply returns `RUNNING`, poll the update-status endpoint for its recorded outcome.

In `deployment`, `running_version` and `running_release_id` identify the running process and its immutable boot release. `selected` reports the release currently selected on disk, or `null` when the installed-layout probe is unavailable. Its `version` and `release_id` are `null` if metadata cannot be read or validated. `read_error` is `null`, `EACCES`, `ENOENT`, `INVALID_METADATA` or `UNAVAILABLE`; it does not expose filesystem paths or raw errors. `matches_running` is `true` only when both the selected directory and release ID match the boot identity; it is `false` when a different selected directory is known, including when its metadata is unreadable, and `null` when the comparison cannot be established. Do not substitute `selected.version` for the running version or infer the active release from the last update record alone.

For explicitly authorized theme-history cleanup, preview before deletion and inspect protection, generation and pending retries. Pruning breaks old revision asset URLs and cannot be undone; see [theme cleanup](themes.md).

For [addressed personal-data tools](personal-data-tools.md), update Web and all Workers before use; migration 0005_interaction_privacy is additive and needs no Theme/content schema migration. Retain case IDs and reconcile later actions before serving a restored old backup. Recipient/export/backup handling stays with the owner; receipts do not certify remote deletion.

[Documentation index](index.md)
