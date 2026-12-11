-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "OutboxKind" ADD VALUE 'PAYMENT_RECEIPT_EMAIL';
ALTER TYPE "OutboxKind" ADD VALUE 'REFUND_STATUS_EMAIL';
ALTER TYPE "OutboxKind" ADD VALUE 'BOOKING_CANCELLATION';
ALTER TYPE "OutboxKind" ADD VALUE 'BOOKING_CANCELLATION_EMAIL';

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "hotelConfirmationNumber" TEXT,
ADD COLUMN     "supplierReferenceId" TEXT;

-- AlterTable
ALTER TABLE "Refund" ADD COLUMN     "attemptedAt" TIMESTAMP(3),
ADD COLUMN     "lastError" TEXT;

-- AlterTable
ALTER TABLE "HotelFavorite" ADD COLUMN     "hotelSnapshot" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "TboCountry" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "lastSeenSyncRunId" UUID;

-- AlterTable
ALTER TABLE "TboDestination" ADD COLUMN     "lastSeenSyncRunId" UUID;

-- AlterTable
ALTER TABLE "TboHotel" ADD COLUMN     "lastSeenSyncRunId" UUID;

-- CreateTable
CREATE TABLE "TboCatalogSyncSchedule" (
    "scope" VARCHAR(64) NOT NULL,
    "nextRunAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "nextDispatchAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSucceededAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TboCatalogSyncSchedule_pkey" PRIMARY KEY ("scope")
);

-- CreateTable
CREATE TABLE "TboCatalogSyncRun" (
    "id" UUID NOT NULL,
    "scope" VARCHAR(64) NOT NULL,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'RUNNING',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "lastError" VARCHAR(100),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TboCatalogSyncRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TboCatalogSyncTask" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "targetId" VARCHAR(16) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseToken" UUID,
    "leaseExpiresAt" TIMESTAMP(3),
    "lastError" VARCHAR(100),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TboCatalogSyncTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BookingCancellation" (
    "id" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'requested',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attemptedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "penaltyAmount" INTEGER,
    "refundAmount" INTEGER,
    "acceptedPenaltyAmount" INTEGER,
    "penaltyExpiresAt" TIMESTAMP(3),
    "lastError" TEXT,

    CONSTRAINT "BookingCancellation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationDelivery" (
    "id" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "providerMessageId" TEXT,
    "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "attemptedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastEventAt" TIMESTAMP(3),
    "lastEventId" TEXT,
    "payload" JSONB,
    "leaseExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TboCatalogSyncRun_scope_status_idx" ON "TboCatalogSyncRun"("scope", "status");

-- CreateIndex
CREATE UNIQUE INDEX "TboCatalogSyncRun_scope_scheduledFor_key" ON "TboCatalogSyncRun"("scope", "scheduledFor");

-- CreateIndex
CREATE INDEX "TboCatalogSyncTask_runId_status_availableAt_idx" ON "TboCatalogSyncTask"("runId", "status", "availableAt");

-- CreateIndex
CREATE INDEX "TboCatalogSyncTask_status_leaseExpiresAt_idx" ON "TboCatalogSyncTask"("status", "leaseExpiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "TboCatalogSyncTask_runId_kind_targetId_key" ON "TboCatalogSyncTask"("runId", "kind", "targetId");

-- CreateIndex
CREATE UNIQUE INDEX "BookingCancellation_bookingId_key" ON "BookingCancellation"("bookingId");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationDelivery_dedupeKey_key" ON "NotificationDelivery"("dedupeKey");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationDelivery_providerMessageId_key" ON "NotificationDelivery"("providerMessageId");

-- CreateIndex
CREATE INDEX "NotificationDelivery_status_createdAt_idx" ON "NotificationDelivery"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Booking_supplierReferenceId_key" ON "Booking"("supplierReferenceId");

-- CreateIndex
CREATE INDEX "TboCountry_scope_lastSeenSyncRunId_idx" ON "TboCountry"("scope", "lastSeenSyncRunId");

-- CreateIndex
CREATE INDEX "TboDestination_scope_lastSeenSyncRunId_idx" ON "TboDestination"("scope", "lastSeenSyncRunId");

-- CreateIndex
CREATE INDEX "TboHotel_scope_lastSeenSyncRunId_idx" ON "TboHotel"("scope", "lastSeenSyncRunId");

-- AddForeignKey
ALTER TABLE "TboCatalogSyncTask" ADD CONSTRAINT "TboCatalogSyncTask_runId_fkey" FOREIGN KEY ("runId") REFERENCES "TboCatalogSyncRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BookingCancellation" ADD CONSTRAINT "BookingCancellation_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

