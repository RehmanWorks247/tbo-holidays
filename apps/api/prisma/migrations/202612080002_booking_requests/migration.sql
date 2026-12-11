CREATE TABLE "BookingRequest" (
  "id" UUID PRIMARY KEY,
  "bookingId" UUID REFERENCES "Booking"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  "flightBookingId" UUID REFERENCES "FlightBooking"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  "requestKey" VARCHAR(64) NOT NULL,
  "category" VARCHAR(20) NOT NULL CHECK ("category" IN ('change', 'assistance')),
  "message" VARCHAR(2000) NOT NULL,
  "reply" VARCHAR(2000),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "answeredAt" TIMESTAMP(3),
  CONSTRAINT "BookingRequest_one_booking" CHECK (num_nonnulls("bookingId", "flightBookingId") = 1),
  CONSTRAINT "BookingRequest_reply_time" CHECK (("answeredAt" IS NULL) = ("reply" IS NULL))
);

CREATE UNIQUE INDEX "BookingRequest_requestKey_key" ON "BookingRequest"("requestKey");
CREATE INDEX "BookingRequest_bookingId_createdAt_idx" ON "BookingRequest"("bookingId", "createdAt");
CREATE INDEX "BookingRequest_flightBookingId_createdAt_idx" ON "BookingRequest"("flightBookingId", "createdAt");
CREATE INDEX "BookingRequest_answeredAt_createdAt_idx" ON "BookingRequest"("answeredAt", "createdAt");
