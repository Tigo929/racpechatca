-- Сообщения владельцу о новых заказах Ozon (просьба 02.01.2027).
CREATE TABLE "OzonOrderAlert" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "marketplaceAccountId" TEXT NOT NULL,
    "orderNumber" TEXT NOT NULL,
    "body" TEXT NOT NULL,

    CONSTRAINT "OzonOrderAlert_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OzonOrderAlert_marketplaceAccountId_orderNumber_key" ON "OzonOrderAlert"("marketplaceAccountId", "orderNumber");

ALTER TABLE "OzonOrderAlert" ADD CONSTRAINT "OzonOrderAlert_marketplaceAccountId_fkey" FOREIGN KEY ("marketplaceAccountId") REFERENCES "MarketplaceAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
