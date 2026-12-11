CREATE TABLE "TboHotelDestination" (
  "scope" VARCHAR(64) NOT NULL,
  "hotelId" VARCHAR(16) NOT NULL,
  "destinationId" VARCHAR(16) NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "lastSeenSyncRunId" UUID,
  PRIMARY KEY ("scope", "hotelId", "destinationId"),
  FOREIGN KEY ("scope", "hotelId") REFERENCES "TboHotel" ("scope", "id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("scope", "destinationId") REFERENCES "TboDestination" ("scope", "id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

INSERT INTO "TboHotelDestination" ("scope", "hotelId", "destinationId", "active", "lastSeenSyncRunId")
SELECT "scope", "id", "destinationId", "active", "lastSeenSyncRunId" FROM "TboHotel";

CREATE INDEX "TboHotelDestination_scope_destinationId_active_idx"
  ON "TboHotelDestination" ("scope", "destinationId", "active");
CREATE INDEX "TboHotelDestination_scope_lastSeenSyncRunId_idx"
  ON "TboHotelDestination" ("scope", "lastSeenSyncRunId");
