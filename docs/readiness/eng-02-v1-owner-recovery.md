# V1 private owner incident recovery

Approved model: sole-owner administration and manual recovery.

Use the private owner operator interface for interactive owner
confirmation and initial commissioning. Production commissioning
must integrate this interface before activation.

The interface establishes terminal visibility before execution,
displays the disposition directly and never automatically retries.
If the terminal disconnects, reconcile before any further action.

## Recovery procedure

1. Stop further administrative mutations.
2. Preserve the operation identifiers and available evidence.
3. Independently reconcile the exact tenant, member, membership,
   permission, grant, operation, proof and reciprocal audit record.
   For initial commissioning, use the founder grant and owner
   approval reference instead of an operation proof.
4. Distinguish durable commitment from current grant state.
   Missing records alone do not establish rollback.
5. If an unwanted grant remains active, treat it as an incident.
6. Obtain fresh authorization for any corrective action.
7. Verify and record the final durable outcome.

A late acknowledgement does not establish a late physical commit.
An uncertain outcome is not permission to retry.

## Sole-owner access continuity

Maintain independent owner-controlled provider and infrastructure
account recovery access.

Credential recovery must use the authorized identity-provider
recovery process and subsequent NRDC security validation.

If the original founder permission is revoked, initial commissioning
must remain closed. Do not bypass authentication, directly rewrite
grant records or rerun initial commissioning.

Such a lockout requires a separately assessed, owner-authorized
recovery procedure under existing NRDC governance.

The current commissioning recovery evidence does not certify
recovery from subsequent founder revocation or credential loss.

## Deferred to Priority V2

Delegated administration, automated incident recovery and advanced
incident dashboards and notifications.

No public administrative route or additional authority is created
by this operator interface.