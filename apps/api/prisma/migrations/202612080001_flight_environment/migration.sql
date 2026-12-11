ALTER TABLE "FlightQuote"
  ADD COLUMN "supplierEnvironment" TEXT NOT NULL DEFAULT 'staging',
  ADD CONSTRAINT "FlightQuote_supplierEnvironment_check"
    CHECK ("supplierEnvironment" IN ('staging', 'production'));
