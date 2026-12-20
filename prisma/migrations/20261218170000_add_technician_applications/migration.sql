CREATE TYPE "TechnicianApplicationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
ALTER TYPE "PaymentStatus" ADD VALUE 'CANCELLED';

CREATE TABLE "technician_applications" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "credentialType" VARCHAR(120) NOT NULL,
  "credentialNumber" VARCHAR(255),
  "issuingAuthority" VARCHAR(255),
  "notes" VARCHAR(5000),
  "status" "TechnicianApplicationStatus" NOT NULL DEFAULT 'PENDING',
  "rejectionReason" VARCHAR(5000),
  "reviewerId" TEXT,
  "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "technician_applications_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "technician_application_documents" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "applicationId" TEXT,
  "fileName" VARCHAR(255) NOT NULL,
  "mediaType" VARCHAR(100) NOT NULL,
  "byteSize" INTEGER NOT NULL,
  "content" BYTEA NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "technician_application_documents_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "technician_applications_userId_key" ON "technician_applications"("userId");
CREATE INDEX "technician_applications_status_submittedAt_idx" ON "technician_applications"("status", "submittedAt");
CREATE INDEX "technician_application_documents_ownerId_applicationId_idx" ON "technician_application_documents"("ownerId", "applicationId");

ALTER TABLE "technician_applications" ADD CONSTRAINT "technician_applications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "technician_applications" ADD CONSTRAINT "technician_applications_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "technician_application_documents" ADD CONSTRAINT "technician_application_documents_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "technician_application_documents" ADD CONSTRAINT "technician_application_documents_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "technician_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
