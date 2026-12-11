ALTER TYPE "OutboxKind" ADD VALUE 'PACKAGE_DOCUMENT_EMAIL';
CREATE TABLE "PackageDocument" (
  id UUID PRIMARY KEY,
  "packageOfferId" UUID NOT NULL REFERENCES "TboPackageOffer"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  title VARCHAR(100) NOT NULL,
  kind VARCHAR(16) NOT NULL CHECK (kind IN ('itinerary','hotel-voucher','flight-ticket','transfer-voucher')),
  digest VARCHAR(64) NOT NULL,
  content BYTEA NOT NULL CHECK (octet_length(content) BETWEEN 16 AND 5242880),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "withdrawnAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "PackageDocument_packageOfferId_digest_key" ON "PackageDocument"("packageOfferId", digest);
CREATE INDEX "PackageDocument_packageOfferId_createdAt_idx" ON "PackageDocument"("packageOfferId","createdAt");
