NRDC CONTROL PLANE PARTICIPATION CONTRACT V1
OWNER-APPROVED
----------------------------------------------------------------

PURPOSE

Establish the minimum architectural contract every NRDC module must satisfy to participate safely in the NRDC platform.

The contract applies retrospectively to existing modules and prospectively to future modules.

It does not require every module to possess its own backup implementation. It requires every module to expose enough truthful information for NRDC to understand its capability, dependencies, authority, health, failure behavior, containment, continuity, replacement, recovery, requalification and re-entry.

1. MODULE DEFINITION

An NRDC Module is an independently identifiable platform capability that:
- performs a coherent platform responsibility;
- exposes a defined contract or boundary;
- can be reasoned about independently of its internal implementation;
- has identifiable dependencies and consumers;
- has an independent lifecycle/failure state meaningful to the platform;
- can potentially be replaced, upgraded, disabled, degraded or versioned without redefining the entire NRDC platform.

A module is not automatically every TypeScript file, class, database table, Prisma model, React component, helper, utility, function, test suite, migration, API route, provider SDK or adapter implementation.

Those may be components of a module.

An adapter may qualify as a module when it represents an independently replaceable capability implementation with meaningful lifecycle/failure behavior.

2. PERMANENT MODULE IDENTITY

Every legitimate module ultimately receives a permanent canonical identifier:

NRDC-MOD-0001 through NRDC-MOD-NNNN.

Identity survives renaming, implementation replacement, provider changes, version changes, refactoring and temporary removal from service.

Historical identity must not be erased when implementation changes.

3. CAPABILITY IS DISTINCT FROM IMPLEMENTATION

NRDC must distinguish the capability required from the implementation currently providing it.

Capability != Module Implementation != Provider.

Dependencies should reference required capabilities wherever practical rather than unnecessarily hard-coding implementations.

4. MANDATORY MODULE MANIFEST

Every module must ultimately expose a machine-readable manifest sufficient to describe:

- module identity
- module version
- capabilities provided
- capabilities required
- optional capabilities
- incompatible capabilities
- implementation type
- provider binding
- tenant scope
- lifecycle state
- health contract
- failure contract
- degraded-mode contract
- isolation contract
- replacement contract
- recovery contract
- requalification contract
- re-entry contract
- security boundary
- data authority
- persistence authority
- observability contract
- evidence contract
- version compatibility
- configuration requirements
- operational dependencies
- customer-impact classification
- roadmap/V1 classification

The exact technical schema is an engineering implementation matter. These semantics are mandatory.

5. DEPENDENCY DECLARATION

Material runtime dependencies must not be hidden from the Control Plane.

Dependencies must support classification including:

REQUIRED
OPTIONAL
FALLBACK
DEGRADED
OPERATIONAL
PROHIBITED / INCOMPATIBLE

6. DIRECTIONAL FAILURE PROPAGATION

Failure propagates only through actual dependency relationships.

Failure of one capability must not automatically fail unrelated capabilities or organizational containers.

Blast radius must remain limited to actual dependency requirements.

7. HEALTH VOCABULARY

Control Plane-compatible health semantics must support:

HEALTHY
DEGRADED
STALE
UNCERTAIN
FAILED
QUARANTINED
RECOVERING
REQUALIFYING

UNKNOWN or UNCERTAIN must never be silently interpreted as HEALTHY.

8. EVIDENCE DETERMINES HEALTH

A module is not healthy merely because it did not throw an exception.

Health must derive from appropriate evidence for that capability, which may include dependency availability, successful operations, freshness, invariant checks, connectivity, provider responses, integrity validation, latency/error boundaries, reconciliation, synthetic probes or production evidence.

9. FAILURE CONTRACT

Modules must declare applicable failure behavior:

FAIL CLOSED
FAIL DEGRADED
FAIL OVER
ISOLATE

The correct behavior is capability-specific.

10. BLAST-RADIUS DECLARATION

Modules must identify their legitimate failure boundary.

Possible scopes include operation, asset, product, variant, collection, tenant, subsystem or platform.

The smallest truthful containment boundary must be preferred.

11. REPLACEMENT CONTRACT

Where replacement is permissible, a valid substitute must satisfy the required capability contract, including applicable version, data semantics, security, tenant isolation, integrity, operational guarantees, evidence and performance requirements.

Similarity alone does not qualify a substitute.

12. PRIMARY / SECONDARY / TERTIARY CONTINUITY

Capabilities may support:

PRIMARY IMPLEMENTATION
SECONDARY IMPLEMENTATION
TERTIARY IMPLEMENTATION
DECLARED DEGRADED PATH
SAFE FAILURE

Not every module requires multiple implementations.

Continuity strategy is capability-specific.

13. NO UNCONTROLLED FAILOVER

Before a fallback becomes authoritative, it must be established as:

AVAILABLE
COMPATIBLE
AUTHORIZED
QUALIFIED
SUFFICIENTLY HEALTHY

If these cannot be established, do not fail over.

14. QUARANTINE

A materially uncertain module may be QUARANTINED.

Quarantine prevents new authoritative work from being routed to the module while preserving state and evidence, containing blast radius and permitting investigation/recovery.

15. REPAIR DOES NOT EQUAL RECOVERY

Repair alone does not authorize return to service.

Applicable lifecycle is:

FAILED / QUARANTINED
→ DIAGNOSED
→ REPAIRED
→ TESTED
→ ADVERSARIALLY TESTED where appropriate
→ REQUALIFIED
→ CONTROLLED REENTRY
→ MONITORED
→ HEALTHY

Low-risk modules may use appropriately simplified stages.

16. CONTROLLED RE-ENTRY

Architecture must permit appropriate re-entry mechanisms such as shadow operation, limited traffic, canary operation, comparative verification, staged restoration, rollback and final promotion where warranted.

V1 does not require implementation of every advanced mechanism.

17. STATE PRESERVATION DURING FAILOVER

Continuity behavior must distinguish:

STATELESS
STATE-COMPATIBLE
STATE-RECONCILIATION REQUIRED
NON-FAILOVERABLE

Failover must never silently corrupt authoritative state.

18. AUTHORITY OWNERSHIP

Every module must declare the truth domain it owns.

One authoritative owner exists per truth domain.

Consumers and derived-state systems must not silently become competing authorities.

19. TENANT BOUNDARY

Every module must explicitly declare GLOBAL, TENANT-SCOPED or another formally approved isolation model.

Tenant state, evidence, failover, caching and recovery must not cross tenant boundaries without explicit authorization.

20. SECURITY BOUNDARY

Modules must identify applicable trust, authentication, authorization, secrets, provider-credential, privileged-operation, customer-surface and administrative boundaries.

Failover cannot weaken security requirements.

21. PROVIDER NEUTRALITY

External providers must remain behind NRDC capability boundaries wherever applicable.

Provider implementations are adapters to NRDC architecture; providers do not become NRDC architecture.

22. VERSION COMPATIBILITY

Modules must ultimately provide sufficient compatibility information to determine whether relevant versions can safely operate together.

23. OBSERVABILITY

Production-critical modules must expose enough evidence to determine:

- what the module is doing;
- whether it is healthy;
- when state changed;
- why state changed;
- what depends on it;
- what is affected;
- what continuity action occurred.

This does not require a dedicated dashboard for every module.

24. DECISION PROVENANCE

Automated and administrative continuity decisions must ultimately be auditable.

Quarantine, failover, replacement selection, qualification and re-entry decisions must preserve appropriate reason/evidence/provenance.

25. HUMAN AUTHORITY BOUNDARIES

The Control Plane may make only decisions delegated to it.

Some transitions may be automatic.

Others may require Admin, Senior Admin, Owner, tenant administrator or another explicitly authorized actor.

Automation does not imply unlimited authority.

26. CONFIGURATION ENGINE RELATIONSHIP

NRDC distinguishes:

A. Machine Configuration & Orchestration Engine:
core platform machinery for capabilities, modules, dependencies, compatibility, replacement, health, continuity and configuration validity.

B. Guided Business Builder:
later customer-facing configuration functionality using the underlying machinery.

The customer-facing builder may remain later-roadmap while machine-level foundations are first-class infrastructure.

27. CONTROL PLANE SELF-RESILIENCE

The Control Plane must not become a single catastrophic point of failure.

Architecture must support safe behavior including preservation of last-known-valid configuration, fail-static behavior where appropriate, local/distributed enforcement where appropriate, authoritative-evidence recovery and avoidance of unnecessary dependence on continuous central intelligence for already-safe operation.

28. CONTROL PLANE FAILURE MUST NOT AUTOMATICALLY STOP NRDC

Loss of orchestration decision capability must not unnecessarily terminate otherwise safe operation under a previously valid configuration.

Unsafe reconfiguration may stop while safe existing service continues.

29. V1 VERSUS FUTURE AUTOMATION

V1 Control Plane foundation must establish applicable:

- canonical module identity
- module manifest
- capability declarations
- dependency declarations
- authority ownership
- lifecycle states
- health contract
- failure semantics
- blast radius
- isolation semantics
- replacement compatibility
- degraded-mode declaration
- requalification requirements
- tenant/security boundary
- evidence requirements
- version/provenance foundation

Later maturity may add advanced automatic health arbitration, automated failover, sophisticated routing, predictive failure, autonomous quarantine/repair, shadow validation, staged automatic re-entry, dynamic optimization, visualization and guided customer configuration.

30. EXISTING-MODULE CONFORMANCE

No existing NRDC module is grandfathered.

Every discovered module begins NOT AUDITED and must be evaluated as applicable against:

CONFORMANT
RETROFIT REQUIRED
REDESIGN REQUIRED

Where evidence is insufficient, use UNVERIFIED.

NOT APPLICABLE may be used only for individual requirements where justified, not as an escape from module-level audit.

31. EVIDENCE REQUIREMENT FOR CONFORMANCE

A module cannot be classified CONFORMANT merely because its architecture appears appropriate.

Conformance requires supporting evidence such as implementation, interfaces/types, schema, tests, migrations, readiness records, dependency inspection, failure behavior, security boundaries or provider abstraction as applicable.

Insufficient evidence = UNVERIFIED.

32. RETROFIT SEVERITY

RETROFIT REQUIRED is subdivided:

R1 — DECLARATIVE
Manifest, metadata or dependency-declaration work where existing implementation fundamentally satisfies the contract.

R2 — BOUNDED
Instrumentation, lifecycle, health/failure behavior or interface changes without fundamental redesign.

R3 — STRUCTURAL
Meaningful refactoring across module boundaries.

REDESIGN REQUIRED
Existing architecture fundamentally conflicts with the applicable Control Plane contract.

33. V1 REMEDIATION PRIORITY

Conformance findings are prioritized:

P0 — V1 RELEASE BLOCKER
P1 — V1 REQUIRED
P2 — HOOK NOW / AUTOMATE LATER
P3 — LATER

Audit findings do not automatically authorize remediation.

34. CANONICAL MODULE REGISTER

The census must produce an authoritative NRDC Canonical Module Register containing, as evidence supports:

- NRDC Module ID
- canonical name
- capability
- implementation status
- roadmap classification
- evidence
- dependencies
- consumers
- authority domain
- tenant scope
- provider binding
- health contract
- failure contract
- blast radius
- continuity strategy
- replacement candidates
- requalification contract
- Control Plane conformance
- retrofit severity
- V1 remediation priority
- open evidence gaps

35. CENSUS DOCTRINE

Module boundaries derive from repository and architecture evidence, not from Parent Classification count.

Parent #1–55 is a cross-reference source, not a module inventory.

One Parent may contain several modules.

Several Parents may consume one shared module.

Some Parents may represent requirements rather than modules.

36. GROUND-ZERO AUDIT ORDER

Audit from platform foundation forward, using dependency order where appropriate:

foundation/shared contracts
→ persistence/data authority
→ security/tenant boundaries
→ provider/adapters
→ editor
→ Gallery/assets/storage/transformation
→ publication/presentation
→ storefront
→ commerce/payment/fulfillment boundaries
→ operational/supporting systems
→ later hooks

37. NO BLIND RETROFIT

Inspect everything.

Change only demonstrated gaps.

Existing implementations satisfying the applicable contract are CONFORMANT and must be preserved rather than rewritten merely to use a newer pattern.

38. NO PERMANENT SPLIT-STANDARD PLATFORM

Temporary migration state is permitted.

Permanent architectural bifurcation between old-standard NRDC and new-standard NRDC is not.

Existing modules ultimately converge on the applicable Control Plane Participation Contract for their roadmap level.

39. FUTURE MODULE GATE

After adoption of this contract, every new NRDC module must satisfy applicable Control Plane requirements as part of Definition of Done.

This prevents the retrospective conformance backlog from continuing to grow.

40. GOVERNING DOCTRINE

NRDC is a capability-oriented modular platform governed by a first-class Control Plane.

Every module must declare its capabilities, dependencies, authority, health, failure semantics, isolation boundary, continuity strategy, evidence requirements, security and tenant boundaries, and requalification/re-entry behavior.

No existing module is grandfathered.

Existing modules are inspected from the platform foundation forward and preserved where conformant, retrofitted where deficient, and redesigned only where necessary.

New modules must satisfy the applicable Control Plane Participation Contract as part of Definition of Done.

Failure must remain contained to actual dependencies.

Substitution must be qualified rather than assumed.

Loss of the Control Plane itself must not unnecessarily destroy otherwise safe continuing service.

OWNER DOCTRINE:

INSPECT EVERYTHING.
CHANGE ONLY DEMONSTRATED GAPS.
NO BLIND RETROFIT.
NO PERMANENT OLD/NEW SPLIT STANDARD.
