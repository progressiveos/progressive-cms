# Third-party components

The AGPL-3.0-only grant applies to Progressive OS Ltd.'s first-party materials.
Dependencies and bundled third-party assets retain their original licenses,
copyright statements and notices. Their license files must accompany redistribution.
The exact dependency versions are recorded in package-lock.json and, for
first-party packages with their own dependencies, their package-lock.json files.

## Bundled Admin assets

- Manrope: Copyright 2018 The Manrope Project Authors, SIL Open Font License 1.1.
  The complete license is retained at apps/admin/public/fonts/manrope/LICENSE.txt
  and in the installed Admin assets.
- Font Awesome Free: copyright Fonticons, Inc. The upstream license distinguishes
  icons (CC BY 4.0), fonts (SIL OFL 1.1) and code (MIT). The complete upstream
  notices are retained at apps/admin/public/vendor/fontawesome/LICENSE.txt and
  with the installed assets. These materials are not relicensed as AGPL-3.0-only.

## JavaScript and native dependencies

The runtime ZIP contains dependency packages and their upstream license/notice
files in node_modules, including extension-local node_modules. Do not remove
those notices when redistributing. React, Tiptap OSS/ProseMirror, Fastify,
LiquidJS and other dependencies remain under their respective upstream licenses.
No proprietary Tiptap editor features are included.

### Canvas and invariant

Distribute [the notices](THIRD_PARTY_CANVAS_INVARIANT.txt) and
[the file inventory](THIRD_PARTY_CANVAS_INVARIANT.json) with the runtime
and source. The MIT grant for @napi-rs/canvas covers the binding. The
Linux x86-64 GNU binary also incorporates third-party code with separate
terms. This software is based in part on the work of the Independent JPEG Group.
Portions of this software are copyright © 1996-2026 The FreeType Project
(https://freetype.org). All rights reserved.

For the MPL-2.0 components cssparser, cssparser-color, cssparser-macros and
dtoa-short, see the direct source URLs and SHA-256 values in the notices.
Supply **progressive-cms-canvas-1.0.9-mpl-sources.zip** alongside the release.
It contains the four unmodified source archives and their checksums.
The inventory distinguishes build inputs from paths observed in the binary.

@epic-web/invariant 1.0.0 is MIT-licensed. Its published package and tagged
source identify Kent C. Dodds as author. Preserve its README and metadata
together with the MIT terms reproduced in the notices.

### Sharp and libvips

Sharp is Apache-2.0. Its separately distributed, replaceable libvips binaries
and bundled libraries include LGPL and other licenses; they are not first-party
AGPL-3.0-only code. The @img/sharp-libvips-*/README.md and versions.json files
identify the included libraries and versions. Preserve them, their license files,
and users' ability to replace/rebuild these libraries.

The complete native library license/notice texts are supplied in
THIRD_PARTY_NATIVE_NOTICES.txt. THIRD_PARTY_NATIVE_SOURCES.json identifies the
native packages/binaries, original source URLs, versions, checksums and matching
source archive. Distribute **progressive-cms-native-sources-sharp-libvips-1.3.4.zip**
and its SHA-256 sidecar alongside every official release using these binaries,
at https://github.com/progressiveos/progressive-cms/releases . The source archive
contains the pinned upstream build repository, 33 library archives/patches, the pinned GVDB subproject and
357 Rust crate archives verified against librsvg's Cargo.lock; original notices
and build modifications remain available. It is part of the release's legal
supply, not an optional paid download or a source request requiring credentials.

Users may rebuild or replace the libvips shared object in
node_modules/@img/sharp-libvips-*/lib; no application signature check prevents
replacement. The archive records upstream tooling/commands; no bit-reproducible
native rebuild or offline toolchain is claimed. Preserve these licenses/notices
and corresponding-source access when redistributing native binaries. The package
license allowlist alone is not evidence of these distribution obligations.

The unmodified Apache 2.0 terms in LICENSE-Apache-2.0.txt accompany Apache-licensed components. Keep all applicable upstream NOTICE files, change notices and attribution. This copy does not create an alternative license for new first-party code.

The built Admin includes third-party license texts in apps/admin/dist/third-party-licenses.json. See SBOM.cdx.json in the runtime distribution for component identities and the original license files for the terms that apply.
