ALTER TYPE "OutboxKind" ADD VALUE 'FLIGHT_FULFILLMENT';
ALTER TYPE "OutboxKind" ADD VALUE 'FLIGHT_STATUS_CHECK';
CREATE TYPE "FlightBookingStatus" AS ENUM ('AWAITING_PAYMENT', 'AWAITING_FULFILLMENT', 'BOOKING', 'HELD', 'TICKETING', 'TICKETED', 'REVIEW_REQUIRED', 'FAILED');
CREATE TABLE "FlightQuote" (
  "id" UUID PRIMARY KEY, "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "supplierScope" TEXT NOT NULL, "supplierReference" TEXT NOT NULL, "reconciliationReference" TEXT NOT NULL,
  "criteria" JSONB NOT NULL, "itinerary" JSONB NOT NULL, "pricingSnapshot" JSONB NOT NULL,
  "fareRules" JSONB NOT NULL, "services" JSONB NOT NULL, "isLcc" BOOLEAN NOT NULL, "refundable" BOOLEAN NOT NULL,
  "passportRequired" BOOLEAN NOT NULL, "bookingSupported" BOOLEAN NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL, "consumedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "FlightQuote_userId_expiresAt_idx" ON "FlightQuote"("userId","expiresAt");
CREATE TABLE "FlightBooking" (
  "id" UUID PRIMARY KEY, "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "quoteId" UUID NOT NULL REFERENCES "FlightQuote"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "idempotencyKey" UUID NOT NULL, "requestHash" VARCHAR(64) NOT NULL, "reconciliationReference" TEXT NOT NULL,
  "currency" VARCHAR(3) NOT NULL, "totalAmount" INTEGER NOT NULL CHECK ("totalAmount" BETWEEN 0 AND 2000000000),
  "travellers" JSONB NOT NULL,"contact" JSONB NOT NULL, "paymentStatus" "PaymentStatus" NOT NULL DEFAULT 'PAYMENT_PENDING',
  "status" "FlightBookingStatus" NOT NULL DEFAULT 'AWAITING_PAYMENT', "version" INTEGER NOT NULL DEFAULT 0,
  "supplierReference" TEXT, "supplierBookingId" TEXT, "pnr" TEXT, "bookAttemptedAt" TIMESTAMP(3), "ticketAttemptedAt" TIMESTAMP(3),
  "failureCode" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "FlightBooking_quoteId_key" ON "FlightBooking"("quoteId");
CREATE UNIQUE INDEX "FlightBooking_userId_idempotencyKey_key" ON "FlightBooking"("userId","idempotencyKey");
CREATE UNIQUE INDEX "FlightBooking_reconciliationReference_key" ON "FlightBooking"("reconciliationReference");
CREATE INDEX "FlightBooking_userId_createdAt_idx" ON "FlightBooking"("userId","createdAt");
CREATE INDEX "FlightBooking_status_updatedAt_idx" ON "FlightBooking"("status","updatedAt");
