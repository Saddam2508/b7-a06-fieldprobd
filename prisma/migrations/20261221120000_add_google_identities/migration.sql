CREATE TABLE "google_identities" (
    "id" TEXT NOT NULL,
    "googleSub" VARCHAR(255) NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "google_identities_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "google_identities_googleSub_key" ON "google_identities"("googleSub");
CREATE UNIQUE INDEX "google_identities_userId_key" ON "google_identities"("userId");

ALTER TABLE "google_identities"
ADD CONSTRAINT "google_identities_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
