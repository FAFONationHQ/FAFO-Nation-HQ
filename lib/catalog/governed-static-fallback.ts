import type { CatalogDiscoveryResult } from "./port";
import {
  readGovernedStaticPresentation,
  type StaticPresentation,
} from "./governed-static-mapping";

export type GovernedStaticFallbackResult =
  | Readonly<{
      source: "CANONICAL";
      canonical: CatalogDiscoveryResult;
    }>
  | Readonly<{
      source: "APPROVED_STATIC_PRESENTATION";
      canonical: CatalogDiscoveryResult;
      presentation: StaticPresentation;
    }>;

export async function resolveGovernedStaticFallback(
  canonical: CatalogDiscoveryResult,
  authorityInputs?: Parameters<typeof readGovernedStaticPresentation>,
): Promise<GovernedStaticFallbackResult> {
  const canonicalOnly = Object.freeze({
    source: "CANONICAL" as const,
    canonical,
  });

  if (
    canonical.disposition !== "CANONICAL_ABSENCE" ||
    !Array.isArray(authorityInputs)
  ) return canonicalOnly;

  try {
    const presentation = await readGovernedStaticPresentation(
      ...authorityInputs
    );

    if (presentation === undefined) return canonicalOnly;

    return Object.freeze({
      source: "APPROVED_STATIC_PRESENTATION" as const,
      canonical,
      presentation,
    });
  } catch {
    return canonicalOnly;
  }
}
