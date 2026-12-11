BEGIN;

CREATE TABLE "CommunityMembershipCounter" (
    "tenantId" TEXT NOT NULL,
    "lastNumber" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "CommunityMembershipCounter_pkey"
        PRIMARY KEY ("tenantId"),
    CONSTRAINT "CommunityMembershipCounter_positive"
        CHECK ("lastNumber" >= 0),
    CONSTRAINT "CommunityMembershipCounter_tenantId_fkey"
        FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
        ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE "CommunityMembershipNumber" (
    "membershipId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "memberNumber" BIGINT NOT NULL DEFAULT 0,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CommunityMembershipNumber_pkey"
        PRIMARY KEY ("membershipId"),
    CONSTRAINT "CommunityMembershipNumber_positive"
        CHECK ("memberNumber" > 0),
    CONSTRAINT "CommunityMembershipNumber_membershipId_memberId_tenantId_fkey"
        FOREIGN KEY ("membershipId", "memberId", "tenantId")
        REFERENCES "TenantMembership"("id", "memberId", "tenantId")
        ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "CommunityMembershipNumber_tenantId_memberNumber_key"
    ON "CommunityMembershipNumber"("tenantId", "memberNumber");

CREATE FUNCTION allocate_community_membership_number()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."memberNumber" IS DISTINCT FROM 0 THEN
        RAISE EXCEPTION 'Membership numbers must be allocated by the database';
    END IF;

    PERFORM 1
      FROM "TenantMembership" tm
      JOIN "User" u ON u."id" = tm."memberId"
      JOIN "Tenant" t ON t."id" = tm."tenantId"
     WHERE tm."id" = NEW."membershipId"
       AND tm."memberId" = NEW."memberId"
       AND tm."tenantId" = NEW."tenantId"
       AND tm."status"::text = 'ACTIVE'
       AND u."status"::text = 'ACTIVE'
       AND t."status"::text = 'ACTIVE'
     FOR SHARE OF tm, u, t;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active canonical membership prerequisites not established';
    END IF;

    INSERT INTO "CommunityMembershipCounter" AS c
        ("tenantId", "lastNumber")
    VALUES (NEW."tenantId", 1)
    ON CONFLICT ("tenantId") DO UPDATE
        SET "lastNumber" = c."lastNumber" + 1
    RETURNING "lastNumber" INTO NEW."memberNumber";

    NEW."assignedAt" := CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$;

CREATE TRIGGER community_membership_number_allocate
BEFORE INSERT ON "CommunityMembershipNumber"
FOR EACH ROW
EXECUTE FUNCTION allocate_community_membership_number();

CREATE FUNCTION protect_community_membership_number()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Assigned membership numbers cannot be deleted';
    END IF;

    IF NEW IS DISTINCT FROM OLD THEN
        RAISE EXCEPTION 'Assigned membership numbers are immutable';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER community_membership_number_immutable
BEFORE UPDATE OR DELETE ON "CommunityMembershipNumber"
FOR EACH ROW
EXECUTE FUNCTION protect_community_membership_number();

CREATE FUNCTION protect_community_membership_counter()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Membership counters cannot be deleted';
    END IF;

    IF NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
       OR NEW."lastNumber" <> OLD."lastNumber" + 1 THEN
        RAISE EXCEPTION 'Invalid membership counter transition';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER community_membership_counter_protected
BEFORE UPDATE OR DELETE ON "CommunityMembershipCounter"
FOR EACH ROW
EXECUTE FUNCTION protect_community_membership_counter();

COMMIT;