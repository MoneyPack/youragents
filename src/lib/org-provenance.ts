import { t } from "@/lib/i18n";
import type { InstalledPackageMetadata } from "../../shared/wire";

export interface OrgLibraryInstall {
  installId: string;
  packageId: string;
  name: string;
  release: string;
  status: "installed" | "withdrawn" | "removed";
  publisher: string;
}

export function packageProvenance(
  stamp: InstalledPackageMetadata | undefined,
  installs: readonly OrgLibraryInstall[] = [],
): { line: string; withdrawn: string | null } | null {
  if (stamp?.source !== "org") return null;
  const publisher = stamp.publisher?.name ?? "";
  const install = installs.find((candidate) => candidate.installId === stamp.installId);
  return {
    line: publisher
      ? t("orgLibrary.provenance", { name: stamp.name, release: stamp.release, publisher })
      : t("orgLibrary.provenanceFile", { name: stamp.name, release: stamp.release }),
    withdrawn: install?.status === "withdrawn" ? t("orgLibrary.withdrawn", { name: install.publisher || publisher }) : null,
  };
}
