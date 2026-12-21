-- Чек-лист «карточка Ozon обработана ИИ» (просьба владельца 22.12.2026).
CREATE TABLE "OzonCardAiCheck" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "marketplaceAccountId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "checkedById" TEXT,

    CONSTRAINT "OzonCardAiCheck_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OzonCardAiCheck_marketplaceAccountId_code_key" ON "OzonCardAiCheck"("marketplaceAccountId", "code");

ALTER TABLE "OzonCardAiCheck" ADD CONSTRAINT "OzonCardAiCheck_marketplaceAccountId_fkey" FOREIGN KEY ("marketplaceAccountId") REFERENCES "MarketplaceAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
