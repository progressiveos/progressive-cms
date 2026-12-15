export function verifyCanvasAndInvariant(root: string, noticesRoot?: string): void;
export function writeReleaseSbom(
  stage: string,
  releaseManifest: {
    readonly releaseId: string;
    readonly gitCommit: string;
    readonly version: string;
    readonly builtAtUtc: string;
    readonly first_party_extensions: readonly {
      readonly id: string;
      readonly version: string;
      readonly dir: string;
    }[];
  },
): void;
