// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { escapeHtmlString as escapeHtml } from "@pcms/core";
import type { ExtensionCatalog } from "@pcms/extensions/internal";
import type { ReleaseBuildMetadata } from "@pcms/operations";
import type { FastifyInstance } from "fastify";

const path = "/.well-known/pcms-source";
const discover = `<${path}>; rel="about"; title="Corresponding Source"`;

interface Options {
  release: ReleaseBuildMetadata | undefined;
  version: string;
  file: string | undefined;
  catalog: Pick<ExtensionCatalog, "get">;
}

function download(value: unknown): string {
  if (typeof value !== "string" || !/^https:\/\/[^\s?#]+$/.test(value)) throw new Error();
  const url = new URL(value);
  if (url.username || url.password || url.pathname === "/") throw new Error();
  return url.href;
}

// Read once alongside the running release and verified extension catalog. No URL
// or file comes from a request. Never send the operator's document back verbatim.
function sources({ release, file, catalog }: Options) {
  const links: { name: string; url: string }[] = [];
  if (!release || release.gitDirty || !/^[a-f0-9]{40}$/.test(release.gitCommit)) {
    if (file) throw new Error();
    return links;
  }
  if (!file) {
    if (release.sourceUrl) links.push({ name: "Core", url: download(release.sourceUrl) });
    return links;
  }
  if (!isAbsolute(file)) throw new Error();
  const { core, extensions = [] } = JSON.parse(readFileSync(file, "utf8"));
  if (
    core.releaseId !== release.releaseId ||
    core.commit !== release.gitCommit ||
    !Array.isArray(extensions)
  )
    throw new Error();
  links.push({ name: "Core", url: download(core.url) });
  const seen = new Set<string>();
  for (const ext of extensions) {
    const artifact = catalog.get(ext.id);
    const pkg = artifact?.independentPackage;
    if (
      !artifact ||
      !pkg?.source ||
      seen.has(ext.id) ||
      artifact.manifest.version !== ext.version ||
      pkg.digest !== ext.digest ||
      pkg.source.commit !== ext.commit ||
      pkg.source.content_sha256 !== ext.content_sha256
    )
      throw new Error();
    seen.add(ext.id);
    links.push({
      name: `${artifact.manifest.id} ${artifact.manifest.version} · ${pkg.source.commit} · ${pkg.digest}`,
      url: download(ext.url),
    });
  }
  return links;
}

export function registerSourceOffer(server: FastifyInstance, options: Options) {
  const { release } = options;
  let links: ReturnType<typeof sources> = [];
  try {
    links = sources(options);
  } catch {
    // A stale offer during an update must not stop a site or advertise another build.
    server.log.warn(
      "Corresponding Source configuration is invalid or does not match the running release",
    );
  }
  const identity = release
    ? [release.version, release.releaseId, release.gitCommit, release.gitDirty ? "modified" : ""]
        .join(" ")
        .trim()
    : `${options.version} (development)`;
  const list = links
    .map(
      ({ name, url }) =>
        `<li><a href="${escapeHtml(url)}" rel="noreferrer">${escapeHtml(name)} — Скачать исходники / Download source</a></li>`,
    )
    .join("");
  const page = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Исходный код / Corresponding Source</title></head><body><main><h1>Исходный код / Corresponding Source</h1><p>Progressive CMS · ${escapeHtml(identity)}</p><p>© 2026 Progressive OS Ltd. · <a rel="license noreferrer" href="https://www.gnu.org/licenses/agpl-3.0.html">AGPL-3.0-only</a> · Без гарантий / No warranty</p>${list ? `<ul>${list}</ul>` : "<p>Ссылка на исходный код этой сборки не настроена. / No source download configured for this build.</p>"}</main></body></html>`;
  server.get(path, async (_request, reply) =>
    reply
      .header("cache-control", "no-store")
      .header("referrer-policy", "no-referrer")
      .header("x-robots-tag", "noindex")
      .header(
        "content-security-policy",
        "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      )
      .type("text/html; charset=utf-8")
      .send(page),
  );

  server.addHook("onSend", async (request, reply, payload) => {
    const route = request.url.split("?", 1)[0] ?? "";
    if (route === path || route.startsWith("/preview")) return payload;
    const html = String(reply.getHeader("content-type")).startsWith("text/html");
    if (html || route === "/mcp" || route.startsWith("/api/")) {
      const previous = reply.getHeader("link");
      reply.header("link", previous ? `${previous}, ${discover}` : discover);
    }
    // The Admin shell has a localized link of its own. Only touch complete
    // public documents, never streams, previews, fragments or API payloads.
    if (
      !html ||
      !links.length ||
      typeof payload !== "string" ||
      route.startsWith("/admin/") ||
      route.startsWith("/api/") ||
      reply.hasHeader("content-encoding") ||
      !/<html[\s>]/i.test(payload)
    )
      return payload;
    const end = payload.search(/<\/body\s*>\s*(?:<\/html\s*>)?\s*$/i);
    if (end < 0) return payload;
    const label = /<html\b[^>]*\blang=["']ru\b/i.test(payload) ? "Исходный код" : "Source code";
    const link = `<a href="${path}" rel="about noreferrer" data-pcms-source>${label}</a>`;
    reply.removeHeader("content-length");
    reply.removeHeader("etag");
    return payload.slice(0, end) + link + payload.slice(end);
  });
}
