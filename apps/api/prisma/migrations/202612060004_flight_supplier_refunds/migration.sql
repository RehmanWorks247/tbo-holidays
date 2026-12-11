ALTER TYPE "OutboxKind" ADD VALUE 'FLIGHT_TICKET_REFUND';
ALTER TABLE "FlightCancellation"
  ADD COLUMN "refundQuoteId" UUID,
  ADD COLUMN "refundQuoteRef" TEXT,
  ADD COLUMN "refundCredit" INTEGER CHECK ("refundCredit" BETWEEN 0 AND 2000000000),
  ADD COLUMN "automatedRefund" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "refundReceipt" JSONB;
