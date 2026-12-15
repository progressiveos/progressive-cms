// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";

const productLicense = "AGPL-3.0-only";

// A new native payload can change embedded licenses without changing the
// wrapper's MIT declaration. Bind the notices to the exact files we ship.
export function verifyCanvasAndInvariant(root, noticesRoot = root) {
  const manifest = JSON.parse(
    readFileSync(join(noticesRoot, "THIRD_PARTY_CANVAS_INVARIANT.json"), "utf8"),
  );
  const digest = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")).packages;
  assert.equal(manifest.schema, "pcms-graphics-attribution/1");
  assert.equal(manifest.notices.file, "THIRD_PARTY_CANVAS_INVARIANT.txt");
  assert.equal(digest(join(noticesRoot, manifest.notices.file)), manifest.notices.sha256);
  for (const name of ["@epic-web/invariant", "@napi-rs/canvas", "@napi-rs/canvas-linux-x64-gnu"]) {
    const dir = join(root, "node_modules", name);
    const expected = manifest.packages[name];
    // The GNU binding is optional on other platforms.
    if (
      name === "@napi-rs/canvas-linux-x64-gnu" &&
      !existsSync(dir) &&
      (process.platform !== "linux" ||
        process.arch !== "x64" ||
        existsSync(join(root, "node_modules/@napi-rs/canvas-linux-x64-musl")))
    ) {
      continue;
    }
    const pinned = lock[`node_modules/${name}`];
    assert.equal(pinned.integrity, expected.integrity, `Review npm integrity for ${name}`);
    const actual = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    assert.equal(actual.name, name);
    assert.equal(actual.version, expected.version, `Review notices for ${name} ${actual.version}`);
    const files = readdirSync(dir, { recursive: true })
      .filter((file) => !lstatSync(join(dir, file)).isDirectory())
      .map((file) => file.split(sep).join("/"))
      .sort();
    assert.deepEqual(files, Object.keys(expected.files).sort(), `Review files for ${name}`);
    for (const [file, hash] of Object.entries(expected.files)) {
      assert.equal(digest(join(dir, file)), hash, `Review attribution for ${name}/${file}`);
    }
  }
}

/** Flat inventory of the staged release, not a list of possible lockfile targets. */
export function writeReleaseSbom(stage, releaseManifest) {
  verifyCanvasAndInvariant(stage);
  const read = (path) => readFileSync(join(stage, path), "utf8");
  const json = (path) => JSON.parse(read(path));
  const dirs = (path) =>
    readdirSync(join(stage, path), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => `${path}/${entry.name}`)
      .sort();
  const components = [];
  function component(ref, name, version, expression, type = "library") {
    assert.match(name, /^(?:@[\w.-]+\/)?[\w.-]+(?: [\w.-]+)*$/);
    if (version !== undefined) assert.match(version, /^[\w.+-]+$/);
    assert.match(expression, /^[A-Za-z0-9().+ -]+$/, `Missing or invalid license for ${name}`);
    return { type, "bom-ref": ref, name, version, licenses: [{ expression }] };
  }

  // Walk package boundaries only. Workspace links are not followed. Unlike a
  // recursive package.json search this skips examples, fixtures and test data.
  function installed(path) {
    if (!existsSync(join(stage, path))) return;
    for (const dir of dirs(path)) {
      for (const pkg of dir.startsWith(`${path}/@`) ? dirs(dir) : [dir]) {
        const { name, version, license } = json(`${pkg}/package.json`);
        components.push(component(pkg, name, version, license));
        installed(`${pkg}/node_modules`);
      }
    }
  }
  installed("node_modules");
  for (const dir of [...dirs("packages"), "apps/web", "apps/worker"]) {
    const { name, version, license } = json(`${dir}/package.json`);
    assert.equal(license, productLicense, dir);
    components.push(component(dir, name, version, license));
    installed(`${dir}/node_modules`);
  }
  for (const { dir, id, version } of releaseManifest.first_party_extensions) {
    // Custom compositions can add independently licensed packages. Never
    // infer their SPDX expression from a bundled license text or the CMS.
    const notice = read(`${dir}/NOTICE`);
    const spdx = /^SPDX-License-Identifier: ([A-Za-z0-9().+ -]+)$/m.exec(notice)?.[1]?.trim();
    components.push(
      spdx
        ? component(dir, id, version, spdx)
        : {
            type: "library",
            "bom-ref": dir,
            name: id,
            version,
            description: `See ${dir}/LICENSE and ${dir}/NOTICE.`,
          },
    );
    installed(`${dir}/node_modules`);
  }
  for (const dir of [...dirs("skills"), ...dirs("themes")]) {
    const path = dir.startsWith("themes/") ? `${dir}/theme.json` : `${dir}/manifest.json`;
    if (!existsSync(join(stage, path))) continue;
    const { id, version } = json(path);
    components.push(component(dir, id, version, productLicense));
  }

  // Vite reports dependencies actually included in emitted chunks. Keep the
  // upstream notices in the original JSON, not in the component identifiers.
  const admin = "apps/admin/dist";
  const bundled = json(`${admin}/third-party-licenses.json`);
  assert.ok(
    bundled.some(({ name }) => name === "react"),
    "Admin package inventory incomplete",
  );
  components.push(component(admin, "@pcms/admin", releaseManifest.version, productLicense));
  for (const { name, version, identifier } of bundled) {
    if (name.startsWith("@pcms/")) assert.equal(identifier, productLicense);
    components.push(component(`admin:${name}@${version}`, name, version, identifier));
  }
  const icons = `${admin}/vendor/fontawesome`;
  const font = `${admin}/fonts/manrope`;
  const iconVersion = read(`${icons}/css/all.min.css`).match(/Font Awesome Free ([\d.]+)/)?.[1];
  assert.ok(read(`${icons}/LICENSE.txt`).includes("CC BY 4.0"));
  assert.ok(read(`${font}/LICENSE.txt`).includes("SIL OPEN FONT LICENSE"));
  components.push(
    component(font, "Manrope", undefined, "OFL-1.1", "file"),
    component(icons, "Font Awesome Free", iconVersion, "MIT AND OFL-1.1 AND CC-BY-4.0", "file"),
  );

  // The npm wrapper's LGPL declaration does not apply to every embedded
  // library. Retain upstream versions and refer to the complete native notices.
  for (const pkg of json("THIRD_PARTY_NATIVE_SOURCES.json").packages) {
    const terms = new Map();
    for (const line of read(`node_modules/${pkg.name}/README.md`).split("\n")) {
      const row = /^\|\s*([\w-]+)\s*\|\s*([^|]+)\|$/.exec(line);
      if (row) terms.set(row[1], row[2].trim());
    }
    for (const [name, version] of Object.entries(pkg.libraries)) {
      const library = name === "uhdr" ? "libultrahdr" : name;
      const license = terms.get(library) ?? terms.get(`lib${library}`);
      components.push({
        type: "library",
        "bom-ref": `native:${pkg.name}:${name}`,
        name,
        version,
        ...(license ? { licenses: [{ license: { name: license } }] } : {}),
        description: `Bundled in ${pkg.name}. See its README.md and THIRD_PARTY_NATIVE_NOTICES.txt.`,
      });
    }
  }
  const root = json("package.json");
  assert.equal(root.license, productLicense);
  assert.equal(root.version, releaseManifest.version);
  const bom = {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    version: 1,
    metadata: {
      timestamp: releaseManifest.builtAtUtc,
      component: component(
        releaseManifest.releaseId,
        root.name,
        root.version,
        root.license,
        "application",
      ),
      properties: [{ name: "pcms:gitCommit", value: releaseManifest.gitCommit }],
    },
    components,
  };
  writeFileSync(join(stage, "SBOM.cdx.json"), `${JSON.stringify(bom, null, 2)}\n`);
}
