ALTER TYPE "FlightBookingStatus" ADD VALUE 'CANCELLED';
ALTER TYPE "OutboxKind" ADD VALUE 'FLIGHT_RELEASE';
ALTER TYPE "OutboxKind" ADD VALUE 'FLIGHT_RELEASE_CHECK';
ALTER TABLE "FlightBooking" ADD COLUMN "tickets" JSONB;
CREATE TABLE "FlightCancellation" (
  "bookingId" UUID PRIMARY KEY REFERENCES "FlightBooking"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "status" TEXT NOT NULL DEFAULT 'requested' CHECK ("status" IN ('requested','quoted','accepted','processing','cancelled')),
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "quoteId" UUID, "penaltyAmount" INTEGER CHECK ("penaltyAmount" BETWEEN 0 AND 2000000000),
  "expiresAt" TIMESTAMP(3), "quoteReference" TEXT, "acceptedAt" TIMESTAMP(3), "attemptedAt" TIMESTAMP(3),
  "operatorId" UUID, "confirmedAt" TIMESTAMP(3), "finalReference" TEXT,
  "refundAmount" INTEGER CHECK ("refundAmount" BETWEEN 0 AND 2000000000)
);
CREATE INDEX "FlightCancellation_status_requestedAt_idx" ON "FlightCancellation"("status","requestedAt");
