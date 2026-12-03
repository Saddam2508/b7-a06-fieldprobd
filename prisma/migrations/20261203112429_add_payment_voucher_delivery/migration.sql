-- CreateTable
CREATE TABLE "payment_voucher_deliveries" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sentAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_voucher_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_voucher_deliveries_paymentId_key" ON "payment_voucher_deliveries"("paymentId");

-- CreateIndex
CREATE INDEX "payment_voucher_deliveries_status_updatedAt_idx" ON "payment_voucher_deliveries"("status", "updatedAt");

-- AddForeignKey
ALTER TABLE "payment_voucher_deliveries" ADD CONSTRAINT "payment_voucher_deliveries_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
