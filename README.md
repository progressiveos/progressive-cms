# <a href="https://github.com/progressiveos/progressive-cms/releases/download/v1.0.0-rc.43/progressive-cms-v1.0.0-rc.43-20261215T033701Z-bfd3098.zip"><img src="apps/admin/public/brand/mark-2026.svg" width="34" alt="Download installer ZIP"></a> Progressive CMS

**Build with an AI agent. Hand off a website your client can edit.**

Give your coding agent a brief and design references. It builds a theme, pages and navigation on your own server. Your client can then change the copy, preview a revision and publish it in Admin without opening an AI tool.

**[Download the installer ZIP · RC43 · Linux x64](https://github.com/progressiveos/progressive-cms/releases/download/v1.0.0-rc.43/progressive-cms-v1.0.0-rc.43-20261215T033701Z-bfd3098.zip)** · [Installation guide](docs/installation.md) · [Build your first site](docs/first-site.md)

Self-hosted · Public beta · AGPL-3.0-only

## Try one page first

On an installed site, give your agent the [Site Builder Skill](docs/agent-skills.md) and a short task.

> Draft a services page from my brief. Make the headline, service descriptions and contact button editable in Admin. Show me a preview and wait for approval.

Open the draft in [Admin](docs/admin.md), change the button text and preview the same page. That’s the workflow your client can take over.

## Agent-native website development

An external coding agent works on a real CMS project through documented tools. It can author a custom Liquid theme in your workspace, create structured content through the CMS, inspect previews, and publish the revisions you approve. The result stays editable in Admin; continued maintenance does not require keeping the original agent session.

**Business brief → design references → installation → theme and content → validation → SEO → publication → ongoing maintenance.**

1. **Brief and references:** define the business goals, pages, languages, source materials, and visual direction. The agent translates these into a page plan and editable content.
2. **Installation:** authorize a specific server and follow the native installer, domain, HTTPS, and initial-account setup. Authoring then uses scoped CMS credentials.
3. **Theme and content:** build the design in a Liquid theme; use declared content fields for articles and page sections, managed media, forms, and navigation. Reuse existing Content Types when suitable.
4. **Validation and SEO:** validate revisions, inspect exact previews, check responsive layouts and links, then review titles, canonical URLs, indexing rules, and social images.
5. **Publication:** seal the reviewed revision and publish through the CMS within the authorized scope. Check the resulting public routes and applicable search results.
6. **Maintenance and client handoff:** keep improving the theme and content through documented workflows. A normal editor can open Admin, edit the declared fields, preview, and publish another revision.

The [First Site guide](docs/first-site.md) provides commands and payloads for an installed instance. [Installation](docs/installation.md) covers the separate operator workflow. The [agent workflow](docs/agent-workflow.md) connects discovery, authoring, validation, and editor handoff.

## Using your coding agent or harness

If you use Codex, Claude Code, OpenCode, or another coding-agent harness, check which instruction and transport mechanisms your host supports. Progressive CMS exposes portable **Agent Skills**, a **CLI**, **REST**, and **MCP**; it does not require a particular model or AI provider.

| Mechanism | What the agent uses it for | Start here |
|---|---|---|
| Agent Skills | Follow the site-building or maintenance workflow, with bundled references and examples. | [Installation in your agent and compatibility checks](docs/agent-skills.md) |
| CLI | Run documented discovery, validation, authoring, theme, and publication commands from an authorized workspace. | [CLI guide](docs/cli.md) and [complete command map](docs/cli-map.md) |
| REST | Read and change CMS objects with the current API contract and scoped credentials. | [REST guide](docs/rest-api.md), [operation map](docs/rest-api-map.md), and [OpenAPI](docs/reference/openapi-v1.json) |
| MCP | Use tools advertised by the running instance through a configured MCP connection. | [MCP guide](docs/agents.md) and [tool/protocol map](docs/mcp-map.md) |

A Skill provides instructions, not permissions. CLI/REST access needs the authorized origin, site, environment, and credentials; MCP needs a configured connection. Host-specific Skill setup is documented where available. Format compatibility does not establish a tested session in every named client or an official partnership with its vendor. Check the actual target version and capabilities before making changes.

## Quickstart

### With an AI agent

Give your agent the [installation guide](docs/installation.md), [requirements](docs/requirements.md), and [Operator Skill](skills/progressive-cms-operator/SKILL.md). Authorize the intended server and installation explicitly. Installation requires administrative privileges; ordinary content authoring uses scoped CMS credentials.

Once the CMS is installed, give the agent your brief and the [Site Builder Skill](skills/progressive-cms-site-builder/SKILL.md). Follow the [agent workflow](docs/agent-workflow.md) to discover the installed contracts, create editable content, validate it, and publish only within the authorized scope.

```sh
cms agent bootstrap --json
```

This command is the discovery entry point after configuring the instance URL, site/environment context, and credentials. See [Agent Skills](docs/agent-skills.md) for setup. Choose your own agent and model; ordinary Admin editing requires no AI subscription.

For an installed instance, a concrete authoring request is:

> Use progressive-cms-site-builder to create an editable company website from the supplied brief and design references. Use only the authorized CMS origin, site, and environment. Start with bootstrap, inspect the existing Content Types and active theme, and report missing prerequisites. Build the pages, navigation, media, and forms through documented CMS operations. Validate and preview the revisions, check responsive layouts and SEO, and publish only if this task authorizes it. Finish with the changed object IDs, observed public URLs, validation results, and instructions for a normal editor to continue in Admin.

Supply the business facts and references with the request. Keep credentials in the approved secret channel; the prompt does not grant installation, schema changes, theme activation, or publication authority by itself.

### Install and manage it yourself

1. Get the official ZIP and SHA-256 sidecar from [GitHub Releases](https://github.com/progressiveos/progressive-cms/releases).
2. Verify the checksum and follow the [installation guide](docs/installation.md). Choose local Nginx or an external reverse proxy, and configure HTTPS.
3. Sign in to Admin, change the bootstrap password, and check the installation with `cms doctor`.
4. Follow [First Site](docs/first-site.md) for the content model, theme, navigation, and publishing workflow. Use Admin for ongoing content editing.

The current installation target is Ubuntu 26.04 with systemd, Node.js 24, and PostgreSQL. Read the [exact requirements](docs/requirements.md) before provisioning. See [BUILDING.md](BUILDING.md) if you want to build from source instead of installing an official archive.

## Practical workflows

These guides contain the documented commands, payloads, and checks for each task. They describe reproducible procedures rather than a guarantee about a particular agent's output.

| Task | Workflow and completion check |
|---|---|
| Install Progressive CMS with an agent | [Installation](docs/installation.md) and the [Operator Skill](skills/progressive-cms-operator/SKILL.md): authorized host, verified artifact, configured HTTPS, and installation diagnostics. |
| Build an editable corporate website | [First Site](docs/first-site.md) and the [Site Builder Skill](skills/progressive-cms-site-builder/SKILL.md): theme, declared content, navigation, forms, previews, and editor handoff. |
| Manage content through MCP or the CLI | [MCP](docs/agents.md), [CLI](docs/cli.md), and [Publishing](docs/publishing.md): discover operations, create a draft, edit with its current generation, preview, seal, and publish. |
| Publish and check SEO changes | [Publishing](docs/publishing.md) and [SEO](docs/seo.md): verify the exact revision and public HTML, canonical/indexing metadata, sitemap, and applicable Search state. |
| Hand a site to a client and maintain it | [Admin](docs/admin.md), [Themes](docs/themes.md), and [Operations](docs/operations.md): an editor continues authoring; authorized operators maintain the theme and CMS. |

## Technical capabilities

| Area | Capabilities and reference |
|---|---|
| Content | [Typed content models](docs/content-model.md), visual [RichText with tables and images](docs/richtext.md), and [Block Documents](docs/blocks.md) for structured page composition. |
| Publishing | [Drafts, revisions, CAS editing, preview, sealing, publication, and scheduling](docs/publishing.md). |
| Design | [Liquid themes](docs/themes.md), live theme activation/settings, revision history and rollback; [navigation and breadcrumbs](docs/navigation.md). |
| Media and forms | [Managed media and derivatives](docs/media.md), [forms and submissions](docs/forms.md). |
| Discovery | [Search and reindex](docs/search.md), [SEO metadata, canonical URLs, sitemaps, pagination and ownership verification](docs/seo.md). |
| Automation | [REST API](docs/rest-api.md), [CLI](docs/cli.md), [MCP](docs/agents.md), and supplied [Agent Skills](docs/agent-skills.md). |
| Access control | [Roles, permissions, sessions, and scoped Service Accounts](docs/security.md). Agents remain subject to server-side permissions. |
| Extensions | [Public Extension SDK 2.0](docs/extensions.md) for independent packages; optional capabilities are installed deliberately. |

## Complete interface references

The full interface maps are published with the source and versioned alongside each release. Use the guide for a workflow, then the map for exact commands, operations, arguments, permissions, and error behavior.

| Interface | Task guide | Complete reference |
|---|---|---|
| REST API | [REST guide](docs/rest-api.md) | [Full REST operation map](docs/rest-api-map.md) |
| CLI | [CLI guide](docs/cli.md) | [Full commands and options map](docs/cli-map.md) |
| MCP | [MCP guide](docs/agents.md) | [Full tools and protocol map](docs/mcp-map.md) |
| API schema | [API reference](docs/api-reference.md) | [OpenAPI JSON](docs/reference/openapi-v1.json) |

Inspect the installed instance's discovery and OpenAPI when using optional extensions: its active capabilities can differ from the standard release. The maps document their schema and transport limitations explicitly.

## Your website. Your infrastructure. Your control.

Progressive CMS runs on your own Linux server. Your content, database, media, and themes remain under your control. The resulting website is a normal, editable CMS project that you can operate, modify, and maintain independently.

Developers can build custom themes and integrations. Studios can use agents across website production and hand clients an editable CMS. Business owners retain the site, its source and its data, with freedom to choose who maintains it.

## A different cost model for website production

Much of the repetitive work traditionally done by hand can be performed by AI agents using model inference. Teams can focus their time on creative direction, business requirements, and quality control.

**No per-site CMS license fees. Agent-assisted development shifts much of the production effort toward model usage, infrastructure, creative direction, and human review.** Production costs vary with complexity, model choice, source materials, and human review. The result depends on the brief, the agent's work, and your review; no fixed cost or level of quality is guaranteed by a prompt.

## Architecture and development

Progressive CMS is a TypeScript modular monolith with a Web application, Admin UI, background Worker, CLI, and PostgreSQL. Themes control presentation through Liquid; content remains in versioned CMS documents. A CMS installation does not require a particular AI provider.

Core includes the [public Extension SDK](packages/extensions/src/sdk.ts). The [official Extensions source](https://github.com/progressiveos/progressive-cms-extensions) is a separate repository; source builds verify pinned package versions and digests. For third-party extensions, assess linking, data sharing, independence and distribution before choosing compatible terms. See [licensing](docs/licensing.md). Trusted server extensions execute with application privileges: install only code you trust.

See [BUILDING.md](BUILDING.md), the [extension development guide](docs/extensions.md), and the [documentation index](docs/index.md). English is the primary documentation language; [Russian documentation](docs/ru/index.md) is a partial translation.

## Release status and updates

This is **Progressive CMS 1.0 Public Beta**. Interfaces and operational workflows may still need refinement. Evaluate it for your workload and keep recoverable backups before upgrading.

The first Public Beta uses technical version **`1.0.0-rc.29`**. The `rc` identifier preserves the existing Registry version contract and upgrade order for earlier installations. This is a beta prerelease, not stable 1.0.0.

Every official release has a source tag and an entry in [GitHub Releases](https://github.com/progressiveos/progressive-cms/releases), with the **installable ZIP, SHA-256 checksum, release manifest, and release notes**. GitHub's generated source archives serve a different purpose from the installable ZIP. Previous release entries, tags, and archives remain available; new versions do not overwrite old artifacts.

The official Registry provides the same release artifact for native update workflows. See [Operations](docs/operations.md) for updates and recovery. Publication does not automatically update your website.

## Community and contributions

Report reproducible problems through [GitHub Issues](https://github.com/progressiveos/progressive-cms/issues). Include the installed version, expected and actual behavior, and minimal reproduction steps. Remove credentials and personal data from logs and exports. Do not disclose exploitable security issues in public issues.

Pull requests are welcome for review under AGPL-3.0-only with a DCO 1.1 sign-off; no CLA is required. Contributions are reviewed for correctness, product scope, and maintenance cost. Progressive OS maintains the product direction and official release process.

## License and attribution

Progressive CMS is an original product of Progressive OS, licensed from 1.0.0-rc.43 under the [GNU Affero General Public License, version 3 only](LICENSE) (AGPL-3.0-only). Earlier Apache-2.0 releases retain their original terms. Modified network versions must prominently offer all remote users free access to the corresponding source. See [source access](docs/operations.md) and [license boundaries](docs/licensing.md). Commercial use and modification are permitted, with no per-site CMS license fee or required promotional credit on your website.

See [NOTICE](NOTICE), [third-party notices](THIRD_PARTY_NOTICES.md), and the [trademark policy](TRADEMARKS.md). Dependencies and bundled third-party assets retain their own licenses.

[Progressive CMS](https://p-cms.com) · [Русский сайт](https://p-cms.ru)

### Distributing a network build

Build from a clean commit. Offer the matching complete source for your deployed version, including build scripts and corresponding extension sources. For a fixed distribution, pass `--source-url` to the release builder with an immutable public HTTPS archive path containing the full Core commit. The builder records that URL without contacting it. For an operator mirror or separately deployed packages, follow the [operator instructions](docs/operations.md#source-offer). Check the actual download anonymously after deployment. An upstream branch does not represent local changes.
