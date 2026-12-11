CREATE TABLE "HolidayEnquiry" (
    "id" UUID NOT NULL PRIMARY KEY,
    "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "planKey" VARCHAR(64) NOT NULL,
    "plan" JSONB NOT NULL,
    "reply" VARCHAR(2000),
    "answeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "HolidayEnquiry_userId_planKey_key" ON "HolidayEnquiry"("userId", "planKey");
CREATE INDEX "HolidayEnquiry_answeredAt_createdAt_idx" ON "HolidayEnquiry"("answeredAt", "createdAt");
CREATE INDEX "HolidayEnquiry_userId_createdAt_idx" ON "HolidayEnquiry"("userId", "createdAt");
