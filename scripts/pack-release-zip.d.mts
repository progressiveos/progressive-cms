export function publicInstaller(version: string): { name: string; url: string; link: string };
export function releaseZipName(
  version: string,
  releaseId: string,
  sourceUrl: string | undefined,
  readReadme: () => string,
): string;
export function packReleaseZip(
  outRoot: string,
  releaseId: string,
  artifactPath: string,
  builtAt?: Date,
): Promise<void>;
export function assertReleaseZipPermissions(artifactPath: string): void;
