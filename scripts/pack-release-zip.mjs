import { spawnSync } from "node:child_process";
import { join } from "node:path";

const githubDownloads = "https://github.com/progressiveos/progressive-cms/releases/download/";

// The README is part of the commit, so future links cannot include its SHA
// or the build time. The ZIP root and manifests still carry the full release ID.
export function publicInstaller(version) {
  const match = /^\d+\.\d+\.\d+(?:-rc\.(\d+))?$/.exec(version);
  if (!match) throw new Error(`Invalid public installer version: ${version}`);
  const name =
    version === "1.0.0-rc.43"
      ? "progressive-cms-v1.0.0-rc.43-20261215T033701Z-bfd3098.zip"
      : `progressive-cms-v${version}-linux-x64.zip`;
  const label = match[1] ? `RC${match[1]}` : `v${version}`;
  const url = `${githubDownloads}v${version}/${name}`;
  return { name, url, link: `[Download the installer ZIP · ${label} · Linux x64](${url})` };
}

// Only the official GitHub source offer selects the public distribution.
// Local builds, forks and operator mirrors keep their release-ID filenames.
export function releaseZipName(version, releaseId, sourceUrl, readReadme) {
  const localName = `progressive-cms-${releaseId}.zip`;
  if (!sourceUrl?.startsWith(githubDownloads)) return localName;
  const installer = publicInstaller(version);
  if (!sourceUrl.startsWith(`${githubDownloads}v${version}/`))
    throw new Error("Source and installer must use the same GitHub release tag");
  if (version === "1.0.0-rc.43" && installer.name !== localName)
    throw new Error("Cannot reuse the published RC43 installer name");
  const readme = readReadme();
  if (
    !readme.startsWith(`# <a href="${installer.url}">`) ||
    readme.match(/\[[^\]\n]*\]\([^)]+\)/)?.[0] !== installer.link
  )
    throw new Error("Public README must link to this installer first");
  return installer.name;
}

/** Packs the staged release directory into the product-wide zip artifact
 * (top-level <releaseId>/ prefix — same layout the tar.gz used to have). */
export async function packReleaseZip(outRoot, releaseId, artifactPath, builtAt) {
  const { readdirSync, createWriteStream } = await import("node:fs");
  const yazl = (await import("yazl")).default;
  const zip = new yazl.ZipFile();
  const { lstatSync, realpathSync } = await import("node:fs");
  const visited = new Set();
  const addFile = (path, name) => {
    const mode = lstatSync(path).mode & 0o111 ? 0o100755 : 0o100644;
    zip.addFile(path, name, { mode, ...(builtAt ? { mtime: builtAt } : {}) });
  };
  const addDir = (absolute, relative) => {
    zip.addEmptyDirectory(`${releaseId}/${relative}`, {
      mode: 0o40755,
      ...(builtAt ? { mtime: builtAt } : {}),
    });
    for (const entry of readdirSync(absolute, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )) {
      const childAbsolute = join(absolute, entry.name);
      const childRelative = relative === "" ? entry.name : `${relative}/${entry.name}`;
      const entryName = `${releaseId}/${childRelative}`;
      if (entry.isSymbolicLink()) {
        // Workspace links (node_modules/@pcms/* → ../../packages/*) resolve
        // inside the tree; file links are followed as files (cycle-guarded).
        const real = realpathSync(childAbsolute);
        if (visited.has(real)) continue;
        if (lstatSync(real).isDirectory()) {
          visited.add(real);
          addDir(real, childRelative);
        } else {
          addFile(real, entryName);
        }
        continue;
      }
      if (entry.isDirectory()) {
        addDir(childAbsolute, childRelative);
      } else {
        addFile(childAbsolute, entryName);
      }
    }
  };
  addDir(join(outRoot, releaseId), "");
  zip.end();
  await new Promise((resolve, reject) => {
    zip.outputStream
      .pipe(createWriteStream(artifactPath))
      .on("finish", resolve)
      .on("error", reject);
  });
}

export function assertReleaseZipPermissions(artifactPath) {
  const listing = spawnSync("zipinfo", ["-l", artifactPath], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  if (listing.status !== 0) throw new Error(`cannot inspect ZIP permissions: ${listing.stderr}`);
  const rows = listing.stdout.split("\n").filter((line) => /^[d-][rwxstST-]{9}\s/.test(line));
  const expected = listing.stdout.match(/number of entries: (\d+)/);
  if (!expected || rows.length !== Number(expected[1]))
    throw new Error("ZIP permission inventory is incomplete");
  const invalid = rows.filter((line) => !/^(?:drwxr-xr-x|-rw-r--r--|-rwxr-xr-x)\s/.test(line));
  if (invalid.length)
    throw new Error(`release ZIP has unsafe runtime permissions:\n${invalid.join("\n")}`);
}
