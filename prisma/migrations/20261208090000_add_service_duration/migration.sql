-- Existing services have no known duration, so leave them NULL for explicit
-- manual backfill. New service writes require a positive duration in minutes.
ALTER TABLE "services" ADD COLUMN "duration" INTEGER;

ALTER TABLE "services"
ADD CONSTRAINT "services_duration_positive_or_null"
CHECK ("duration" IS NULL OR ("duration" >= 1 AND "duration" <= 1440));
