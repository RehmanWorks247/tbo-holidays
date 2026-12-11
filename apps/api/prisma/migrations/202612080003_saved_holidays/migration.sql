CREATE TABLE "SavedHoliday" (
    "id" UUID NOT NULL PRIMARY KEY,
    "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "planKey" VARCHAR(64) NOT NULL,
    "plan" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "SavedHoliday_userId_planKey_key" ON "SavedHoliday"("userId", "planKey");
CREATE INDEX "SavedHoliday_userId_createdAt_idx" ON "SavedHoliday"("userId", "createdAt");
