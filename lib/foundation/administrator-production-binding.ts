/**
 * Production connection-binding candidate.
 *
 * Configuration validation is not connection qualification,
 * authorization, commissioning or activation.
 *
 * No environment loading, database clients or public routes.
 */

const endpoint =
  "ep-snowy-haze-att2xcla.c-9.us-east-1.aws.neon.tech";

export const administratorProductionBinding = Object.freeze({
  status: "CANDIDATE_NOT_COMMISSIONED",
  activation: "DISABLED",
  endpoint,
  database: "neondb",
  databaseOid: "16394",
  tenant: "fafo-nation",
  issuer: "https://clerk.fafonationhq.com",
  origin: "https://www.fafonationhq.com",
  rpId: "www.fafonationhq.com",
  roles: Object.freeze({
    reader: "fafo_admin_authority_reader",
    issuer: "fafo_admin_proof_issuer",
    administrator: "fafo_admin_runtime",
  }),
} as const);

export type AdministratorProductionRole =
  keyof typeof administratorProductionBinding.roles;

export type AdministratorProductionConfiguration = Readonly<{
  readerDatabaseUrl: string;
  issuerDatabaseUrl: string;
  administratorDatabaseUrl: string;
  databaseOid: string;
}>;

export function matchesAdministratorProductionUrl(
  supplied: unknown,
  role: AdministratorProductionRole,
): boolean {
  try {
    if (
      typeof supplied !== "string"
      || supplied.length > 16384
      || supplied !== supplied.trim()
      || /[\u0000-\u0020\u007f]/.test(supplied)
      || !Object.hasOwn(administratorProductionBinding.roles, role)
    ) return false;

    const url = new URL(supplied);

    if (
      url.protocol !== "postgresql:"
      || url.hostname !== endpoint
      || (url.port !== "" && url.port !== "5432")
      || url.pathname !== "/neondb"
      || url.username !== administratorProductionBinding.roles[role]
      || !url.password
      || url.hash
    ) return false;

    if (
      url.searchParams.get("schema") !== "public"
      || url.searchParams.get("sslmode") !== "require"
      || url.searchParams.get("sslaccept") !== "strict"
      || url.searchParams.get("channel_binding") !== "require"
    ) return false;

    for (const [key, value] of url.searchParams.entries()) {
      if (url.searchParams.getAll(key).length !== 1) {
        return false;
      }

      switch (key) {
        case "schema":
        case "sslmode":
        case "sslaccept":
        case "channel_binding":
          break;

        case "connection_limit":
          if (!/^[1-4]$/.test(value)) return false;
          break;

        case "connect_timeout":
        case "pool_timeout":
          if (!/^[1-5]$/.test(value)) return false;
          break;

        default:
          return false;
      }
    }

    return true;
  } catch {
    return false;
  }
}

export function matchesAdministratorProductionConfiguration(
  supplied: unknown,
): boolean {
  try {
    if (
      typeof supplied !== "object"
      || supplied === null
      || Array.isArray(supplied)
    ) return false;

    const config = supplied as
      AdministratorProductionConfiguration;

    if (
      Object.keys(config).sort().join(",")
      !== "administratorDatabaseUrl,databaseOid,issuerDatabaseUrl,readerDatabaseUrl"
      || config.databaseOid
        !== administratorProductionBinding.databaseOid
    ) return false;

    return (
      matchesAdministratorProductionUrl(
        config.readerDatabaseUrl, "reader",
      )
      && matchesAdministratorProductionUrl(
        config.issuerDatabaseUrl, "issuer",
      )
      && matchesAdministratorProductionUrl(
        config.administratorDatabaseUrl, "administrator",
      )
    );
  } catch {
    return false;
  }
}
