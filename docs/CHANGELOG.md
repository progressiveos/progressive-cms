# Changelog and release notes

## Inquiry delivery and Admin

Lead emails show available answers and contact details, with a direct link to the lead on HTTPS sites. New Progressive HQ deliveries preserve long responses. Review [recipient and delivery settings](forms.md#configure-inquiry-delivery-in-admin) before upgrading. Admin also keeps table actions aligned in access management, revision history and the publication calendar.

## License transition

The [release history](compatibility.md#historical-introductions-and-source-provenance) marks the change from Apache 2.0 to `AGPL-3.0-only`. Commercial use and self-hosting remain available. Operators of modified versions can [configure access to matching source](operations.md#source-offer) without a Registry connection. Read the [announcement in English and Russian](licensing.md).

## Progressive CMS 1.0 Public Beta

**Status:** prerelease, not stable 1.0.0. The current technical version is listed in the [documentation index](index.md) and release metadata.

The Public Beta provides a self-hosted CMS with a native Linux installer, browser Admin, REST API, CLI, MCP interface and editable Liquid themes. Public documentation includes complete interface maps and first-party Skills for site building, content work, SEO and technical privacy readiness. Optional extensions are versioned separately.

The release supports declared Content Types, RichText v2, Block Document v1, revision-based editing and publication, theme activation/history, navigation, media, forms, search, SEO metadata and negotiated Markdown views of published pages with a bounded `/llms.txt` inventory. See the [documentation index](index.md) for the contracts and limitations of each area.

The accepted deployment target is Ubuntu 26.04 with systemd, Node.js 24 and PostgreSQL. Exact requirements and tested database versions are listed in [Requirements](requirements.md). Read the matching release's installation instructions and verify its SHA-256 before installing. The installable ZIP is different from GitHub's generated source archive.

This release does not automatically update existing sites. Back up an installation and review the exact release's compatibility and update instructions before upgrading.

[Documentation index](index.md)
