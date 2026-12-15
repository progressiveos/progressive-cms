# Progressive CMS licensing and source access

## What changed

Starting with the [43rd release candidate of 1.0.0](compatibility.md#historical-introductions-and-source-provenance), Progressive CMS remains open source under the [GNU Affero General Public License, version 3 only](https://www.gnu.org/licenses/agpl-3.0.html) (`AGPL-3.0-only`). Commercial use, creating sites for clients, self-hosting, paid development, integration and support are allowed. Copies previously received under Apache License 2.0 retain their original terms. This change introduces no commercial dual license.

If you modify the program and users interact with that version remotely over a network, [section 13](https://www.gnu.org/licenses/agpl-3.0.html#section13) requires your version to prominently offer all those users access to its Corresponding Source over a network, at no charge, by a customary means of copying it. The source must match the version they use, including your modifications.

## Что изменилось

Начиная с [43-го релиз-кандидата версии 1.0.0](compatibility.md#historical-introductions-and-source-provenance) Progressive CMS остаётся открытым продуктом под лицензией GNU AGPL версии 3 (`AGPL-3.0-only`). Разрешены коммерческое использование, разработка клиентских сайтов, самостоятельный хостинг, платная разработка, интеграция и сопровождение. Для копий, ранее полученных под Apache License 2.0, сохраняются прежние права. Коммерческая двойная лицензия не вводится.

Если вы изменили программу и пользователи взаимодействуют с этой версией по сети, [раздел 13](https://www.gnu.org/licenses/agpl-3.0.html#section13) требует разместить для всех таких пользователей заметное предложение бесплатно получить по сети исходный код работающей версии со всеми вашими изменениями. Откройте `/.well-known/pcms-source` на своём сайте и проверьте доступ к точным исходникам. Одной ссылки на оригинальный проект для изменённой сборки недостаточно.

## What the license covers

| Component | What to check |
|---|---|
| Core and first-party components | This release covers the CMS, Web, Admin, Worker, CLI, MCP server, first-party SDK code, reference code, documentation and official Skills under `AGPL-3.0-only`. The release includes the full text in `LICENSE`. |
| Bundled first-party extensions | Supply their matching source and build inputs with the covered program. Preserve component notices and third-party terms. |
| Progressive Shop | Check the actual Shop package version, license and signed source metadata. For a combined covered distribution, offer matching Core and Shop sources. A separately installed Shop has its own release identity. Updating Core leaves the terms of earlier Shop copies intact. |
| Third-party extensions | Examine copied code, in-process linkage, shared internal structures, control flow and how the result is distributed. Packaging alone cannot establish independence. Separate works merely aggregated with the program can retain their own licenses. |
| Themes, templates and SDKs | The supplied starter and SDK code carry the project license. Review copied or adapted parts when redistributing a theme or client. An independently authored design, stylesheet or template may have its own terms. |
| Content | Authors retain their rights in independent text, images and site data. Operating the CMS does not place them under the CMS license. |
| External applications and AI agents | An independent application that sends ordinary requests to a documented interface does not inherit the license solely through those requests. REST or MCP as a transport alone cannot settle the status of code that incorporates covered components or works as part of a single program. Check SDK linkage and copied Skill materials separately. |

## Offering the right source

1. Identify the running release, commit, package versions and digests. For a modified build, give it a distinct identity. Publish the preferred form for editing, including local modifications, required interface definitions and scripts for building, installing and running it. Include the corresponding versions of covered components and required linked code. Preserve the native source supply and any separate dependency notices.
2. Provide a free network download accessible to everyone who can interact with the modified program. A self-hosted or on-premises source server can do this without a Registry connection. An upstream checkout alone cannot supply local changes.
3. [Configure the source offer](operations.md#source-offer), then verify discovery from public pages, Admin and programmatic clients. A link confined to an administrator account misses other users. For a custom frontend or API client, make the offer visible to its users as well.
4. Recheck after each deployment, extension change and rollback. A correct URL and matching metadata alone cannot establish that an archive is complete. Verify that the sources and documented steps reproduce the relevant program.

Include the build instructions, schemas and configuration examples actually needed to modify and run the software. Keep credentials, private keys, real customer records, database dumps and deployment secrets out of the archive. Substitute safe settings and synthetic data. Under [section 1](https://www.gnu.org/licenses/agpl-3.0.html#section1) some system libraries and unmodified general tools outside the work can be excluded. Record why any exclusion applies to your build.

Conveying copies, including browser code and downloadable binaries, carries separate obligations under [sections 4–6](https://www.gnu.org/licenses/agpl-3.0.html#section4). Preserve notices, identify changes and dates, and supply the license and Corresponding Source as applicable. Review any required installation information for User Products. The full license governs.

## Provenance and attribution

Progressive OS Ltd. supplies the public prose, synthetic company examples and first-party contract references. The starter's heading, text, form and breadcrumb fragments come from the reference theme. Its synthetic fixture supplies validation data. See the [reference notice](reference/NOTICE.txt). The release's `NOTICE`, `THIRD_PARTY_NOTICES.md`, native library notices and dependency licenses preserve separate attributions. Trademarks are covered by `TRADEMARKS.md`.

[Documentation index](index.md)
