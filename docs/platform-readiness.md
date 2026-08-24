# Dynamic Platform Readiness

This document is an implementation-order map, not a claim that foundations are customer-visible. The current public site remains predominantly static and has no customer checkout, authentication, or administrative interface. Server-side Commerce/PostgreSQL foundations and a TEST-only Stripe webhook/runtime boundary exist, but they are not a public production checkout.

## Repository baseline

- Next.js 16 App Router, React 19, strict TypeScript, and Tailwind CSS 4
- Prisma CLI and client pinned to 6.19.3, with PostgreSQL configured through `DATABASE_URL`
- additive Commerce and platform-foundation migrations, plus a Prisma persistence adapter covered against an approved disposable PostgreSQL database
- `lib/prisma.ts` supplies the server client used by the Commerce runtime composition
- `app/api/stripe/webhooks` is a signed, TEST-only provider ingestion route; it is not a public payment initiation API
- FAFO World reads typed static records from `app/fafo-world/deployments.ts`
- all current authored pages are statically generated
- CI verifies generation, lint, route integrity, types, and production build without deployment

## Recommended dependency order

```text
Approved owner policy decisions
  -> provider selection + authentication implementation
  -> data classification + V1 schema design
  -> migrations and server repository boundary
     -> member accounts + privacy controls
        -> opt-in public member locations
     -> public deployment publishing -> database-backed FAFO World
     -> catalog -> cart -> checkout -> order ledger -> fulfillment
     -> Custom Shop project workflow + secure uploads
     -> Media publishing + Community systems
  -> operations/admin authorization
     -> approval, moderation, publishing, commerce, and alert modules
```

Authentication policy and data classification are the first blocking decisions. Schema migrations should follow both, because identity ownership, consent, deletion, and role design change nearly every dynamic entity.

## System readiness matrix

| System | Current state | Can begin independently | Blocking foundations |
| --- | --- | --- | --- |
| Authentication | Not implemented | Decision brief and threat model only | provider/session decisions, email policy, authorization roles |
| Member profiles | Public concept only | UX/content specification | authentication, profile/privacy schema |
| Privacy/visibility | Not implemented | policy and data classification | owner consent rules, authentication |
| Database-backed FAFO World | Static typed prototype | repository/DTO specification | migrations, publication/consent model, admin approval |
| Public deployment publishing | Static public records | editorial and state-machine design | data model, provenance, admin authorization |
| Catalog | Static status pages and product artwork | information architecture | product/variant model, business source of truth |
| Checkout | Provider-neutral server foundations; no customer route/UI | contract and non-production hardening | catalog/pricing integration, customer flow, authorization and release approval |
| Fulfillment | Not implemented | provider abstraction design | order ledger, provider decisions, webhook processing |
| Custom Shop | Informational pages | workflow/state design | identity policy, data model, secure object storage |
| Media | Informational pages | content schema and templates | rights policy, publishing model, admin authorization |
| Community | Informational pages | moderation/recognition policy | member identity, privacy, authorization, moderation |
| Operations/Admin | Shared durable Ops ingestion and module containment foundation; no admin UI | module/permission specification | authentication, role model, approved operator experience |

## Server and client boundaries

Keep database and credentials in server-only modules. Server Components should load public data through repositories and pass narrow serializable DTOs to client islands. Client code must never import Prisma, payment credentials, private account records, fulfillment records, or raw administrative entities.

FAFO World should remain a client rendering island, but its data should move from module constants to a sanitized server DTO. Header and LoadingScreen remain client components for interaction. Most public pages should remain Server Components and statically generated or revalidated where appropriate.

## Environments and delivery

Commerce server code consumes `DATABASE_URL`; provider runtime also requires explicit TEST-only Stripe configuration. Preview builds must not automatically point at production data. CI's placeholder database URL supports Prisma generation only and does not establish a database service.

## Module configuration status

Module configuration is a schema-and-port foundation only. The repository contains the `PlatformModuleConfiguration` schema, validation contracts, a `ModuleConfigurationRepository` interface, and direct Prisma persistence tests. It intentionally has no runtime repository implementation, runtime consumer, or export operation. Those remain future work until an approved consumer requires them.

## Implementation gates

1. Keep the approved decisions in `docs/owner-decision-register.md` encoded in testable domain policy.
2. Select and approve the managed authentication provider and testing dependencies.
3. Review and approve the proposed data model before creating the first migration.
4. Add server-only repository/service boundaries and automated tests.
5. Implement one vertical slice in a non-production environment.
6. Add authorization, audit, rate-limit, and operational failure handling before administrative or transactional release.
7. Complete privacy, security, accessibility, and recovery review before public activation.

## Explicitly out of scope at this baseline

No recommendation in this document authorizes production database use, credential changes, customer payment activation, uploads, production configuration, deployment, or release.
