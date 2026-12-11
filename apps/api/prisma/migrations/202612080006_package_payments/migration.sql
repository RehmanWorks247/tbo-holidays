ALTER TABLE "TboPackageOffer" ADD COLUMN "supplierAccountId" VARCHAR(120);
ALTER TABLE "Payment" DROP CONSTRAINT "Payment_booking_owner_check",
    ADD COLUMN "packageOfferId" UUID REFERENCES "TboPackageOffer"("id") ON UPDATE CASCADE ON DELETE RESTRICT,
    ADD CONSTRAINT "Payment_booking_owner_check" CHECK (num_nonnulls("bookingId","flightBookingId","packageOfferId") = 1);
ALTER TABLE "Refund" DROP CONSTRAINT "Refund_booking_owner_check",
    ADD COLUMN "packageOfferId" UUID REFERENCES "TboPackageOffer"("id") ON UPDATE CASCADE ON DELETE RESTRICT,
    ADD CONSTRAINT "Refund_booking_owner_check" CHECK (num_nonnulls("bookingId","flightBookingId","packageOfferId") = 1);
ALTER TABLE "NotificationDelivery" DROP CONSTRAINT "NotificationDelivery_booking_owner_check",
    ADD COLUMN "packageOfferId" UUID REFERENCES "TboPackageOffer"("id") ON UPDATE CASCADE ON DELETE RESTRICT,
    ADD CONSTRAINT "NotificationDelivery_booking_owner_check" CHECK (num_nonnulls("bookingId","flightBookingId","packageOfferId") = 1);
CREATE UNIQUE INDEX "Payment_packageOfferId_key" ON "Payment"("packageOfferId");
ALTER TABLE "Payment" ADD COLUMN "merchantAccountId" VARCHAR(128),
  ADD CONSTRAINT "Payment_package_merchant_check" CHECK ("packageOfferId" IS NULL OR "merchantAccountId" IS NOT NULL);
ALTER TABLE "Refund" ADD COLUMN "settlementReference" VARCHAR(120),
  ADD CONSTRAINT "Refund_package_evidence_check" CHECK ("packageOfferId" IS NULL OR "settlementReference" IS NOT NULL);
ALTER TYPE "OutboxKind" ADD VALUE 'PACKAGE_PAYMENT_EMAIL';
ALTER TYPE "OutboxKind" ADD VALUE 'PACKAGE_REFUND_EMAIL';
