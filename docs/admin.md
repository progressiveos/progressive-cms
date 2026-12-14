# Admin: editing a site after agent delivery

Contract owner: Core Admin/editor, revision lifecycle and actor permissions.

## Updates and extension permissions

**Market → Updates** offers **Update to this version** for an approved downloadable package when the deployment has a confirmed Registry binding. For an unregistered deployment, an operator with `extensions.manage` can use **Install release from file** and select the official CMS release ZIP; this manual route does not require a Registry binding. Core checks that the file is a ZIP with a valid embedded update manifest and a strictly newer version, then applies it through the standard update orchestrator. The upload limit is 128 MiB; reverse-proxy limits can be lower. Verify the official release checksum before selecting the file. Review every newly requested permission before confirming a managed update; approval records consent but does not grant permission to the current actor. Admin does not accept arbitrary executable source uploads.

## Creator service accounts

After the human OWNER is created, installation provisions the fixed `Site-Creator` service account and writes its one-time credential to `/root/agent-bootstrap.json` with mode `0600`. The operator can issue or rotate it with `cms token bootstrap [--rotate] [--ttl-hours <1..8760>] [--json]`; repeated bootstrap is idempotent, and a rotated credential replaces the previous one. Protect and remove the bootstrap file after securely transferring the credential.

Only this primary creator can request the fixed `Shop-Creator` account, after the trusted `progressive.shop` extension is enabled. It receives the declared Shop permissions and the fixed operational Core permissions. The caller cannot choose account names, scopes or arbitrary targets; site and environment are explicitly bound and clamped to the parent credential. The child cannot delegate. Revoking, expiring or rotating the parent invalidates its child credentials. Disabling Shop removes its handlers and invalidates Shop access, but does not revoke the child's separately granted Core permissions. Repeating a successful issuance does not reveal the secret again; rotate to obtain a replacement.

## Payment provider settings

An operator with `payments.configure` manages connections under **Payments → Providers**. Connecting creates a disabled draft. Enter the provider's ordinary settings and credentials in the form, save, then run **Check settings**. This is a local readiness check; it does not contact the bank or test a payment. Copy the callback URL from the connection card to the provider cabinet before enabling payments.

Saved credential values are never shown again. An empty credential field leaves the saved value unchanged; use the explicit clear action to remove a slot. Settings, credentials and audit details save atomically, with a generation check to prevent overwriting another editor's changes. A stale form must be reloaded and reconciled. Disabling a connection stops new payments but keeps callbacks, history and refunds for existing payments available. See [Payments](payments.md) for the credential store and refund lifecycle.

Open a payment from the **Payments** tab to review the paid, refunded and available amounts and the refund history. Use **Entire balance** or **Partial refund** when the provider and your permission allow it. The form shows item balances for fiscal allocation and asks for confirmation before submitting. The history refreshes while the refund is processing. If the latest result is unclear, read the history and reconcile with the merchant before sending a new request. The [refund guide](payments.md#rest-examples-and-earlier-payments) explains when a missing original receipt limits refunds on older payments.

## Editor account

The human editor signs in with an ordinary Admin user account, not a Service Account token. An operator provisions that user under **Users & Access → Users** and grants the role and site-scoped permissions needed to read/edit content, preview, seal and (if intended) publish, plus media read/write for image replacement. Creating a first public address also requires navigation read/edit access. Site configuration, system recovery and reading/exporting form submissions are separate privileges. A login page or a 200 response is not authenticated acceptance.

The standard Web deployment serves Admin at `<authorized-https-origin>/admin/` (`/admin` redirects there). Open that entry and sign in with the operator-issued editor account, completing any required MFA. API-only deployments may omit the Admin bundle; a missing entry is an operator setup issue. Obtain the permitted external origin from the operator if a proxy changes access; do not infer another host or bypass its controls.

If your operator has enabled Progressive ID, follow the sign-in option shown by Admin. To use an existing CMS account through Progressive ID, link it after a fresh local sign-in. The link keeps the existing account's roles and permissions. See [sign-in modes and account linking](progressive-id.md).

### Set up your authenticator

When your site requires two-factor authentication, Admin opens **Set up authenticator** after sign-in if your account has no active authenticator. If enrollment is optional, sign in and open **Account → Set up authenticator** within five minutes. Generate a setup key, enter it manually into your authenticator app as a time-based account, and submit the six-digit code shown by the app. Keep the key private.

The same steps apply to the site OWNER and to users signing in again after an operator resets their authenticator. After confirmation, sign-ins require a code from that app. If you lose access to the app, ask an authorized operator to [reset the authenticator](operations.md#recover-access-after-an-authenticator-reset).

An authoring agent uses a separate Service Account access token with task-specific scopes, delivered through the approved secret channel. Provision it in **Users & Access → Service accounts**; the token is shown once. Do not give the agent the human editor password, OWNER bootstrap credential or `tokens.manage`. The Admin token wizard currently scopes permissions but does not expose site/environment token bindings. When those restrictions are required, use the documented [`create_access_token` REST operation](rest-api-map.md#create_access_token) with explicit `site_key` and `environment`; the operation requires an authenticated session and CSRF token. The site/environment headers on later requests select context but do not create those restrictions.

## Human continuation test

1. Log in over the supported HTTPS origin and open a news entry created by the agent. Verify title/body/media are declared editable fields, not hidden blocks or pre-rendered HTML. Published entries show their public address and provide **Open on site** when a route exists.
2. If the entry has a publication but no working draft, Admin opens it read-only without creating a draft. Use **View published version** to inspect the current publication; use **Create draft** to edit it. If a draft already exists, **Return to draft** opens that same draft. The workspace labels live and working states separately.
3. Change a paragraph, use formatting and save. Saves, autosaves and publish wait on the same queued writes; a stale edit generation is shown as a conflict for the editor to reread and reconcile. Confirm revision state and edit generation advance. If starting from the published version, verify the new draft uses that version as its base.
4. Insert a table, enter header/data cells, add a row and save. The persisted document must be RichText AST v2. Preview must show the table through Core rendering.
5. Replace the optional principal image with a Media Library asset; preserve meaningful alt text. A missing image remains a valid state where the Content Type allows it.
6. Preview the exact revision, resolve validation issues, seal and publish using the role’s authorized actions. When a new entry has no public address, **Publish on the site** opens a suggested-address dialog; an authorized editor can review the path and publish it with the revision. Verify the actual public page and search projection.

Before publishing, Admin compares the draft's `parent_revision_id` with the current publication pointer. If the published version changed after the draft was created, or an older draft has no recorded base, Admin asks the editor to compare versions and explicitly confirm. Cancel to keep reviewing; after confirmation Admin rereads the pointer and stops if it changed again. Publication generation checks still apply.

## Agent Markdown availability

Admin exposes a site-wide Markdown switch under **Settings** and an entry-level switch in the entry's **SEO** tab. Both default to enabled. The entry switch is hidden while the site-wide switch is off, and its saved value is preserved. These controls govern the published page's Markdown representation and `/llms.txt` listing; ordinary HTML remains available. Permissions, REST paths and the 404/406 behavior are documented in [Markdown representations](markdown.md).

When Admin creates a draft from the displayed published version, it uses that exact SEALED revision as the base. The REST contract also rejects a WORKING source with HTTP 409 `REVISION_NOT_SEALED`; missing and foreign revision ids receive the same 404. See [the draft-base API workflow](publishing.md#inspect-the-published-version-and-draft-base).

In the entry's SEO settings, an editor can provide an explicit Article author as a Person or Organization with a name and optional public URL. This attribution is supplied by the editor, not inferred from the account that saved or published the revision. See [SEO authorship and dates](seo.md#article-authorship-and-dates).

No database edits, private helper scripts or repeat visits from the building agent may be required. If a type/template mismatch prevents editing or sealing, the site has not passed handoff even if its first public render looked correct.

## RichText toolbar

The editor has **Text** and **Structure and HTML** views. The latter shows the current element/structure and rendered editor HTML; the HTML is read-only and can be copied. The editor also shows save time, and the public page link is available when a route exists. The toolbar uses compact icon buttons with translated accessible labels and tooltips on hover/focus. Toggle actions expose pressed state; unavailable actions are disabled.

Supported operations include bold, italic, inline code, heading levels, bullet/numbered lists, blockquote, code block, horizontal rule, link, table, Media Library image, undo and redo. Link editing retains safe target, title and allowed `rel` attributes. When the selection is inside a table, contextual controls add/delete rows and columns, toggle row/column header semantics, edit caption, insert text after the table and delete the table. Images can retain alt/caption through their dialog.

Pasted tables must respect supported rectangular structure and limits; merged cells, unsupported nesting or lossy structures are rejected instead of silently corrupted. A toolbar tooltip does not establish that every conceivable HTML formatting feature is supported. See [RichText](richtext.md).

## Analytics and provider checks

An operator with `analytics.manage` can configure Yandex Metrica, GA4 and Google Tag Manager in **Admin → Settings → Analytics**. Run the diagnostics action with `analytics.read`; settings updates use compare-and-swap generation. The API equivalents are `POST /api/v1/analytics/doctor`, `GET /api/v1/analytics/settings` and `PUT /api/v1/analytics/settings`; see the [API operations](api-reference.md) list for permissions.

Custom network-rule Add/Remove edits are drafts until you click **Save**. Saving a settings object with non-empty `networkRules` requires `analytics.network.manage`; clearing existing rules requires it too, including removal of the last rule. If `networkRules` stays empty, ordinary provider settings need only `analytics.manage`. Changes keep the existing generation check and audit behavior; there are no new request fields.

To run a Yandex Metrica counter check, enable **Allow counter checking in Yandex Metrica**, click **Save**, then reopen the check from Metrica. Keep Admin open; logging out is unnecessary. Site maintenance/technical mode must stay off because anonymous public requests receive HTTP 503. After the check, disable the switch and save again. This counter check is separate from site ownership verification in Webmaster or Search Console; the Analytics ownership link opens **Settings → Site ownership verification** at `/admin/#/settings?tab=verification`.

The Metrica diagnostic allowance is off by default. It adds `yastatic.net` to `script-src` only while the switch is enabled, and temporarily allows `style-src-attr 'unsafe-inline'` across the whole document. It does not add `'unsafe-inline'` to `script-src`; a query parameter alone does not enable either allowance. GTM Preview has its own optional debug mode, also off by default, for Preview/Tag Assistant CSP origins and its `data:` font source. These toggles do not enable arbitrary custom scripts or certify an external provider check.

## Troubleshooting

A 403 on mutation may indicate a missing permission or proxy/origin mismatch; do not disable CSRF/cookie safeguards. A generation conflict requires rereading the WORKING revision. Validation errors identify a JSON-pointer path; fix the declared content shape. See [Errors](errors.md) and [Security](security.md).

Admin Theme history cleanup offers preview, individual selection and irreversible-deletion confirmation; read-only users cannot apply. It is separate from installed-package uninstall. See [theme cleanup](themes.md).

## Optional personal-data tools

Open `/admin/#/interactions/privacy`, or the link in submission/quiz-run/lead details. privacy.manage permits preview, explicit reviewed action and receipt lookup; reading current source values for rectify also uses interactions.read/leads.read. OWNER has the new permission; other roles receive it explicitly. See [personal-data tools](personal-data-tools.md) for source closure, exact retry and recipient decisions. Use of the tool is the owner's choice, not a site activation/publishing requirement.

## Provider activation choices

The owner selects immediate (default), analytics_consent or marketing_consent per provider. Deferred categories isolate bootstrap and loader; granting one does not activate the other. `pcmsConsent` persists choices by site/origin/provider configuration. Revoking loaded managed tags persists denial and reloads the document, also handling cross-tab changes and storage failure; it cannot undo sent/in-flight requests, remove vendor cookies or control arbitrary GTM/theme code. The CMS does not force consent mode on immediate providers. Check the chosen behavior in the actual network; doctor is not vendor certification.

[Documentation index](index.md)
