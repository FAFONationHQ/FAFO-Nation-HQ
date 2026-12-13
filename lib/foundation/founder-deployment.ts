import { PrismaClient } from "@prisma/client";
import { createCommunityAccountRoutes } from "./community-account-routes";
import {
  resolveFounderProductionBinding,
  type FounderProductionConfiguration,
} from "./founder-registration-binding";

export function readFounderDeployment(env = process.env) {
  try {
    if (
      env.NODE_ENV !== "production" ||
      env.VERCEL_ENV !== "production" ||
      env.NRDC_FOUNDER_COMMISSIONING !== "FOUNDER_ONLY"
    ) return null;

    const databaseUrl = env.NRDC_FOUNDER_DATABASE_URL ?? "";
    const db = new URL(databaseUrl);

    if (
      db.protocol !== "postgresql:" ||
      db.username !== "fafo_founder_runtime" ||
      !db.password ||
      db.hostname !== "ep-snowy-haze-att2xcla.c-9.us-east-1.aws.neon.tech" ||
      db.hostname.includes("-pooler.") ||
      db.pathname !== "/neondb" ||
      (db.port && db.port !== "5432") ||
      db.searchParams.get("schema") !== "public" ||
      db.searchParams.get("sslmode") !== "require" ||
      db.searchParams.get("sslaccept") !== "strict" ||
      db.searchParams.get("channel_binding") !== "require"
    ) return null;

    const configuration: FounderProductionConfiguration = Object.freeze({
      environment: "production",
      registrationPhase: "FOUNDER_ONLY",
      issuer: "https://clerk.fafonationhq.com",
      applicationOrigin: "https://www.fafonationhq.com",
      tenantId: "fafo-nation",
      founderProviderSubject: env.NRDC_FOUNDER_SUBJECT ?? "",
      publishableKey: env.NRDC_FOUNDER_CLERK_PUBLIC_KEY ?? "",
      secretKey: env.NRDC_FOUNDER_CLERK_SECRET_KEY ?? "",
    });

    if (resolveFounderProductionBinding(configuration).status !== "BOUND") {
      return null;
    }

    return Object.freeze({ databaseUrl, configuration });
  } catch {
    return null;
  }
}

const disabled = createCommunityAccountRoutes();
let active: ReturnType<typeof createCommunityAccountRoutes> | undefined;

function routes() {
  const deployment = readFounderDeployment();
  if (!deployment) return disabled;

  try {
    return active ??= createCommunityAccountRoutes(
      new PrismaClient({ datasourceUrl: deployment.databaseUrl }),
      deployment.configuration,
    );
  } catch {
    return disabled;
  }
}

export const productionCommunityAccountRoutes = Object.freeze({
  registration: (request: Request) => routes().registration(request),
  dashboard: (request: Request) => routes().dashboard(request),
});


import { createFounderWebAuthnService } from "./founder-webauthn-service";
import { createFounderWebAuthnRequestHandler } from "./founder-webauthn-request";
import { createCommunityMemberDashboardAdmission } from "./community-member-dashboard-admission";

const securityClosed = createFounderWebAuthnRequestHandler();
let securityDatabase: Readonly<{
  url: string;
  client: PrismaClient;
}> | undefined;

export async function productionFounderSecurity(request: Request) {
  const deployment = readFounderDeployment();
  const mode = process.env.NRDC_FOUNDER_SECURITY;

  if (!deployment ||
      (mode !== "ENROLLMENT" && mode !== "VERIFY_ONLY")) {
    return securityClosed(request);
  }

  const digest = mode === "ENROLLMENT"
    ? process.env.NRDC_FOUNDER_ENROLLMENT_DIGEST
    : undefined;

  if (mode === "ENROLLMENT" && !/^[a-f0-9]{64}$/.test(digest ?? "")) {
    return securityClosed(request);
  }

  try {
    if (securityDatabase &&
        securityDatabase.url !== deployment.databaseUrl) {
      return securityClosed(request);
    }

    securityDatabase ??= Object.freeze({
      url: deployment.databaseUrl,
      client: new PrismaClient({
        datasourceUrl: deployment.databaseUrl,
      }),
    });

    const db = securityDatabase.client;

    // Rebind security policy for every request.
    // Never retain enrollment authority across configuration changes.
    const handler = createFounderWebAuthnRequestHandler(
      createFounderWebAuthnService(
        db, deployment.configuration, digest,
      ),
      createCommunityMemberDashboardAdmission(db),
    );

    return await handler(request);
  } catch {
    return securityClosed(request);
  }
}