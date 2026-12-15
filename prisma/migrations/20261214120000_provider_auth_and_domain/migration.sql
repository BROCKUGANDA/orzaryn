-- Phase 2/3: provider credentials, persisted policy decisions, approval
-- entities, mandate attribution on work orders, org budget timezone,
-- evidence access logging. Additive only; safe on existing data.

-- Provider API keys (scoped, hashed, revocable) — replaces x-orz-provider claim.
CREATE TABLE "ProviderKey" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "secretHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "scopes" TEXT NOT NULL DEFAULT 'evidence:submit,order:accept',
    "label" TEXT,
    "expiresAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "ProviderKey_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProviderKey_keyId_key" ON "ProviderKey"("keyId");
CREATE INDEX "ProviderKey_providerId_status_idx" ON "ProviderKey"("providerId", "status");
ALTER TABLE "ProviderKey" ADD CONSTRAINT "ProviderKey_providerId_fkey"
    FOREIGN KEY ("providerId") REFERENCES "Provider"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Persisted deterministic policy decisions (Phase 3).
CREATE TABLE "PolicyDecision" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "agentId" TEXT,
    "mandateId" TEXT,
    "mandateVersion" INTEGER,
    "providerId" TEXT,
    "serviceId" TEXT,
    "quotePublicId" TEXT,
    "workOrderPublicId" TEXT,
    "decision" TEXT NOT NULL,
    "reasonCodes" TEXT NOT NULL DEFAULT '[]',
    "checks" TEXT NOT NULL DEFAULT '[]',
    "amount" BIGINT NOT NULL,
    "asset" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "decisionHash" TEXT NOT NULL,
    "policyVersion" TEXT NOT NULL DEFAULT '1',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PolicyDecision_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PolicyDecision_orgId_createdAt_idx" ON "PolicyDecision"("orgId", "createdAt");
CREATE INDEX "PolicyDecision_agentId_createdAt_idx" ON "PolicyDecision"("agentId", "createdAt");
ALTER TABLE "PolicyDecision" ADD CONSTRAINT "PolicyDecision_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Approval entities bound to exact payload hash (Phase 3).
CREATE TABLE "Approval" (
    "id" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "requestedByType" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Approval_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Approval_orgId_status_idx" ON "Approval"("orgId", "status");
CREATE INDEX "Approval_workOrderId_idx" ON "Approval"("workOrderId");
ALTER TABLE "Approval" ADD CONSTRAINT "Approval_workOrderId_fkey"
    FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Approval" ADD CONSTRAINT "Approval_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ApprovalActor" (
    "id" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "actorType" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ApprovalActor_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ApprovalActor_approvalId_idx" ON "ApprovalActor"("approvalId");
ALTER TABLE "ApprovalActor" ADD CONSTRAINT "ApprovalActor_approvalId_fkey"
    FOREIGN KEY ("approvalId") REFERENCES "Approval"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Evidence access audit (Phase 3).
CREATE TABLE "EvidenceAccessLog" (
    "id" TEXT NOT NULL,
    "evidenceId" TEXT NOT NULL,
    "actorType" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EvidenceAccessLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "EvidenceAccessLog_evidenceId_idx" ON "EvidenceAccessLog"("evidenceId");
ALTER TABLE "EvidenceAccessLog" ADD CONSTRAINT "EvidenceAccessLog_evidenceId_fkey"
    FOREIGN KEY ("evidenceId") REFERENCES "Evidence"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Mandate attribution + supersession chain.
ALTER TABLE "WorkOrder" ADD COLUMN "mandateId" TEXT;
ALTER TABLE "Mandate" ADD COLUMN "supersedesId" TEXT;
ALTER TABLE "Evidence" ADD COLUMN "scanStatus" TEXT NOT NULL DEFAULT 'UNSCANNED';
ALTER TABLE "Organisation" ADD COLUMN "budgetTimezone" TEXT NOT NULL DEFAULT 'UTC';
