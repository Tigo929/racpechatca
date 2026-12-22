-- Путь заказа с площадки после отгрузки: прибыл в пункт, получен (просьба владельца 23.12.2026).
CREATE TABLE "MarketplaceTracking" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "orderId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "substatus" TEXT,
    "shippedAt" TIMESTAMP(3),
    "arrivedAt" TIMESTAMP(3),
    "products" JSONB NOT NULL DEFAULT '[]',
    "arrivalNoticeStatus" TEXT,
    "arrivalNoticeAt" TIMESTAMP(3),

    CONSTRAINT "MarketplaceTracking_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MarketplaceTracking_orderId_key" ON "MarketplaceTracking"("orderId");

CREATE INDEX "MarketplaceTracking_stage_idx" ON "MarketplaceTracking"("stage");

ALTER TABLE "MarketplaceTracking" ADD CONSTRAINT "MarketplaceTracking_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OrderPhoto"("id") ON DELETE CASCADE ON UPDATE CASCADE;
