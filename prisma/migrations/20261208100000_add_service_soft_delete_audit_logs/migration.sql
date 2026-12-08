ALTER TABLE "services" ADD COLUMN "deletedAt" TIMESTAMP(3);
CREATE INDEX "services_deletedAt_createdAt_idx" ON "services"("deletedAt", "createdAt");
CREATE INDEX "bookings_technicianId_scheduledAt_status_idx" ON "bookings"("technicianId", "scheduledAt", "status");

CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "actorId" TEXT,
    "action" VARCHAR(100) NOT NULL,
    "entity" VARCHAR(100) NOT NULL,
    "targetId" VARCHAR(255) NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "audit_logs_actorId_createdAt_idx" ON "audit_logs"("actorId", "createdAt");
CREATE INDEX "audit_logs_entity_targetId_createdAt_idx" ON "audit_logs"("entity", "targetId", "createdAt");
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actorId_fkey"
FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
