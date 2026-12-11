CREATE TABLE "TboPackageOffer" (
  "id" UUID PRIMARY KEY,
  "enquiryId" UUID NOT NULL REFERENCES "HolidayEnquiry"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "version" INTEGER NOT NULL CHECK ("version" > 0),
  "supplierEnvironment" VARCHAR(10) NOT NULL CHECK ("supplierEnvironment" IN ('staging','production')),
  "supplierReference" VARCHAR(120) NOT NULL,
  "quoteHash" VARCHAR(64) NOT NULL,
  "currency" VARCHAR(3) NOT NULL CHECK ("currency" IN ('USD','EUR','GBP','AED','PKR','INR')),
  "netAmount" INTEGER NOT NULL CHECK ("netAmount" > 0),
  "markupAmount" INTEGER NOT NULL CHECK ("markupAmount" >= 0),
  "totalAmount" INTEGER NOT NULL CHECK ("totalAmount" <= 2000000000 AND "totalAmount" = "netAmount"::BIGINT + "markupAmount"),
  "includesFlights" BOOLEAN NOT NULL,
  "inclusions" VARCHAR(2000) NOT NULL,
  "exclusions" VARCHAR(2000) NOT NULL,
  "cancellationTerms" VARCHAR(2000) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "status" VARCHAR(12) NOT NULL DEFAULT 'offered' CHECK ("status" IN ('offered','superseded','requested','confirmed','unavailable')),
  "requestedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "contactEmail" VARCHAR(254),
  "confirmationReference" VARCHAR(120),
  "customerReference" VARCHAR(120),
  "unavailableReason" VARCHAR(2000),
  CHECK (("requestedAt" IS NOT NULL AND "contactEmail" IS NOT NULL) = ("status" IN ('requested','confirmed','unavailable'))),
  CHECK (("completedAt" IS NOT NULL) = ("status" IN ('confirmed','unavailable'))),
  CHECK (("confirmationReference" IS NOT NULL) = ("status" = 'confirmed')),
  CHECK ("customerReference" IS NULL OR "status" = 'confirmed'),
  CHECK (("unavailableReason" IS NOT NULL) = ("status" = 'unavailable'))
);
CREATE UNIQUE INDEX "TboPackageOffer_enquiryId_version_key" ON "TboPackageOffer" ("enquiryId","version");
CREATE INDEX "TboPackageOffer_status_requestedAt_idx" ON "TboPackageOffer" ("status","requestedAt");
CREATE UNIQUE INDEX "TboPackageOffer_one_open_offer" ON "TboPackageOffer" ("enquiryId") WHERE "status" IN ('offered','requested','confirmed');
