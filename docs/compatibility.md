# Versioning and compatibility

<!-- cms-current:start -->
Current Progressive CMS release: **RC44** (`1.0.0-rc.44`).
<!-- cms-current:end -->

This guide describes the current product behavior. Historical release introductions below explain provenance; they do not identify the current product or the installed server. Skill versions and minimum compatible CMS ranges are independent of the release label. The authoritative ranges live in the supplied Skill/theme manifests, not copied version numbers in instructions.

Read `server.cms_version` and `server.release_id` from `cms agent bootstrap --json`. Use the actual server version for theme validation and Skill compatibility. Do not infer it from development `package.json`, source Git tags or a documentation label. Guardian's immutable release metadata identifies release commits and artifacts separately from reviewed Core source SHAs.

| Contract | Documented boundary |
|---|---|
| REST / OpenAPI | 1.0.0 / 3.1.0 |
| Theme | 1.0, manifest v2 |
| Extension | 2.0 |
| RichText | AST v2 only |
| Block Document | envelope v1, independent of RichText |
| Skill manifest | v1 |
| MCP | 2024-11-05 |

Markdown routes and settings are an optional runtime feature; feature-detect them on the installed target. Their documentation does not change the compatibility minimum in a theme or Skill manifest.

## Historical introductions and source provenance

<!-- cms-history:start -->
| Introduction | Contract / public documentation |
|---|---|
| RC44 | Lead notification emails include answers and a direct Admin link. New Progressive HQ intake deliveries preserve long answers. See [Forms](forms.md). |
| RC43 (`1.0.0-rc.43`) | First public release of Progressive CMS under `AGPL-3.0-only`. RC42 (`1.0.0-rc.42`) was the last public Apache 2.0 release. Earlier Apache grants remain in force. See [licensing and source access](licensing.md). |
| RC42 | Core schedules its Web restart after Worker postflight and the update handoff commit. YooKassa 1.0.12 supports trusted checkout redirects, fiscal receipt snapshots, partial refund allocation and verified refund notifications. See [Operations](operations.md), [Payments](payments.md) and [Extensions](extensions.md). |
| RC41 | Progressive ID sign-in and assignment delivery, authenticator setup and reset recovery, site-rooted navigation links, first-render extension translations and bounded Core job history. See [Admin](admin.md), [Progressive ID](progressive-id.md), [Navigation](navigation.md), [Extensions](extensions.md) and [Operations](operations.md). |
| RC40 | Admin can assign a first public address while publishing; collection and Article dates use editorial publication dates; SEO authors support Person or Organization; RichText retains link attributes and resolved image dimensions; inquiry delivery setup and manual Core ZIP installation are documented. See [Publishing](publishing.md), [Admin](admin.md), [Forms](forms.md), [Collections](collections.md), [SEO](seo.md) and [RichText](richtext.md). |
| RC39 | Public extension views can opt into Markdown templates or explicit fallback projections; bounded Markdown discovery includes provable extension views. Bootstrap advertises Markdown capability, and Admin/CLI diagnostics clarify editing and validation states. See [Extensions](extensions.md), [Markdown](markdown.md), [Agent workflow](agent-workflow.md), [Admin](admin.md) and [CLI map](cli-map.md). |
| RC38 | Payment-provider settings and encrypted credential handling, asynchronous refund intents, provider callback handling, and cleanup of superseded SEALED history. See [Payments](payments.md), [Admin](admin.md), [Operations](operations.md) and [Publishing](publishing.md). |
| RC37 | Installer-issued Site-Creator access, constrained Shop-Creator provisioning, independent signed extension package delivery, and compatible public CDN CSP default. See [Admin](admin.md), [Extensions](extensions.md), [Operations](operations.md) and [Configuration](configuration-reference.md). |
| RC16 / RC18 | RichText v2 introduced / runtime became v2-only; retained historical compatibility boundary. See [RichText](richtext.md). |
| RC19 | Content/body-policy corrections, breadcrumbs and social-image inheritance; minimum for the supplied authoring workflows. See [Content Contract](content-contract.md), [Navigation](navigation.md), and [SEO](seo.md). |
| Extension/Payments delta | Public extension and payment contracts. See [Extensions](extensions.md) and [Payments](payments.md). |
| RC24 | Trusted Admin HTTP client. See [Admin](admin.md) and [Security](security.md). |
| RC25 | Periodic jobs, lifecycle obligations, update ordering and Admin screen continuity. See [Operations](operations.md) and [Admin](admin.md). |
| RC26 | Analytics CSP diagnostics and typed site-ownership proof contract. See [Admin](admin.md) and [SEO](seo.md). |
| RC27 | Dedicated ownership tab/provider flow, network-rule removal/save permissions and Metrica checker CSP; canonical installer Registry default and live theme-recovery clarification. See [SEO](seo.md), [Operations](operations.md), and [Themes](themes.md). |

The baseline workflow minimum remains `>=1.0.0-rc.19 <2.0.0-0`; it is not a claim that RC19 is current. RichText generations before rc.18 and internal 0.1.x are outside this workflow. SemVer prerelease matching must use the actual Core resolver: same-tuple later RCs and stable 1.x may satisfy that range, while 2.x and unrelated future minor prereleases do not automatically qualify.
<!-- cms-history:end -->

The exact Core source input, documentation commit and artifact pins are recorded in the immutable metadata for each release; they are separate pins. The managed release block above carries the current product version. This does not claim live-site or vendor acceptance. Preserve the bounded history and compatibility minimums when preparing another release.

Check actual ranges, migrations and rollback policy before an operation. See [Skills](agent-skills.md) and [release inclusion](release-copy.md).

[Documentation index](index.md)
