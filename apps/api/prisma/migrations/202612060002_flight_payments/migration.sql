-- Each reservation/refund belongs to exactly one hotel or flight booking.
ALTER TABLE "Payment"
    ALTER COLUMN "bookingId" DROP NOT NULL,
    ADD COLUMN "flightBookingId" UUID REFERENCES "FlightBooking"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "Payment_booking_owner_check" CHECK (num_nonnulls("bookingId","flightBookingId") = 1);
CREATE UNIQUE INDEX "Payment_flightBookingId_key" ON "Payment"("flightBookingId");
ALTER TABLE "Refund"
    ALTER COLUMN "bookingId" DROP NOT NULL,
    ADD COLUMN "flightBookingId" UUID REFERENCES "FlightBooking"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "Refund_booking_owner_check" CHECK (num_nonnulls("bookingId","flightBookingId") = 1);
ALTER TABLE "NotificationDelivery"
    ALTER COLUMN "bookingId" DROP NOT NULL,
    ADD COLUMN "flightBookingId" UUID REFERENCES "FlightBooking"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "NotificationDelivery_booking_owner_check" CHECK (num_nonnulls("bookingId","flightBookingId") = 1);
ALTER TYPE "OutboxKind" ADD VALUE 'FLIGHT_PAYMENT_EMAIL';
ALTER TYPE "OutboxKind" ADD VALUE 'FLIGHT_REFUND_EMAIL';
ALTER TYPE "OutboxKind" ADD VALUE 'FLIGHT_TICKET_EMAIL';
