BEGIN;
ALTER TABLE "BookingRequest"
  ADD COLUMN "packageOfferId" UUID REFERENCES "TboPackageOffer"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  DROP CONSTRAINT "BookingRequest_one_booking",
  ADD CONSTRAINT "BookingRequest_one_booking" CHECK (num_nonnulls("bookingId", "flightBookingId", "packageOfferId") = 1);
CREATE INDEX "BookingRequest_packageOfferId_createdAt_idx" ON "BookingRequest"("packageOfferId","createdAt");
COMMIT;
