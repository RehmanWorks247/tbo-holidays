CREATE INDEX "TboCatalogSyncTask_claim_order_idx"
  ON "TboCatalogSyncTask" ("runId", "status", "createdAt", "id");
