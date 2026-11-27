-- CP-T1B-1B: durable Module Health evidence, freshness, and qualification.
ALTER TABLE "PlatformModuleHealth"
  ADD COLUMN "evidenceReference" TEXT,
  ADD COLUMN "evidenceObservedAt" TIMESTAMP(3),
  ADD COLUMN "evidenceFreshUntil" TIMESTAMP(3),
  ADD COLUMN "implementationReference" TEXT,
  ADD COLUMN "requiredDependenciesHealthy" BOOLEAN,
  ADD COLUMN "dependencyAssessmentReference" TEXT,
  ADD COLUMN "dependenciesAssessedAt" TIMESTAMP(3),
  ADD COLUMN "decisionActorReference" TEXT,
  ADD COLUMN "decisionServiceReference" TEXT;
