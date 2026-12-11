import type { PrismaClient } from "@prisma/client";

import type {
  FounderProductionConfiguration,
} from "./founder-registration-binding";

import {
  createProductionFounderRegistrationHandler,
  createProductionFounderDashboardHandler,
} from "./founder-registration-production";

import {
  createFounderRegistrationAdmission,
} from "./founder-registration-admission";

import {
  createCommunityMemberDashboardAdmission,
} from "./community-member-dashboard-admission";

type Handler = (request: Request) => Promise<Response>;

type CommunityAccountRoutes = Readonly<{
  registration: Handler;
  dashboard: Handler;
}>;

function unavailable(): Response {
  return Response.json(
    { status: "UNAVAILABLE" },
    {
      status: 503,
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
        "Pragma": "no-cache",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}

/**
 * Internal server composition.
 *
 * Reuses existing registration, authentication,
 * dashboard and shared admission foundations.
 *
 * No browser-controlled configuration.
 * No implicit environment or database fallback.
 */
export function createCommunityAccountRoutes(
  prisma?: PrismaClient,
  configuration?: FounderProductionConfiguration,
): CommunityAccountRoutes {
  const disabled = Object.freeze({
    registration: async () => unavailable(),
    dashboard: async () => unavailable(),
  });

  try {
    if (!prisma || !configuration) return disabled;

    const config = Object.freeze({ ...configuration });

    return Object.freeze({
      registration: createProductionFounderRegistrationHandler(
        prisma,
        createFounderRegistrationAdmission(prisma),
        config,
      ),
      dashboard: createProductionFounderDashboardHandler(
        prisma,
        createCommunityMemberDashboardAdmission(prisma),
        config,
      ),
    });
  } catch {
    return disabled;
  }
}

/**
 * Deliberately closed deployment composition.
 *
 * Opening this boundary requires separately authorized
 * production issuer, runtime permission, perimeter and
 * genuine authentication certification.
 *
 * Environment variables alone cannot activate it.
 */
export const communityAccountRoutes =
  createCommunityAccountRoutes();