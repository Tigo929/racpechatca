-- Отметка «главное фото в Ozon заменено» (просьба владельца 28.12.2026).
CREATE TABLE "OzonMainPhotoMark" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "marketplaceAccountId" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "markedById" TEXT,

    CONSTRAINT "OzonMainPhotoMark_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OzonMainPhotoMark_marketplaceAccountId_offerId_key" ON "OzonMainPhotoMark"("marketplaceAccountId", "offerId");

ALTER TABLE "OzonMainPhotoMark" ADD CONSTRAINT "OzonMainPhotoMark_marketplaceAccountId_fkey" FOREIGN KEY ("marketplaceAccountId") REFERENCES "MarketplaceAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
