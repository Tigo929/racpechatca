-- Макет «Глаза»: редактор в карточке заказа вместо ручной сборки (просьба владельца 22.12.2026).
CREATE TABLE "EyesLayout" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "orderId" TEXT NOT NULL,
    "itemId" TEXT,
    "state" JSONB NOT NULL DEFAULT '{}',
    "photoFile" TEXT,
    "photoWidth" INTEGER,
    "photoHeight" INTEGER,

    CONSTRAINT "EyesLayout_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EyesLayout_orderId_idx" ON "EyesLayout"("orderId");

ALTER TABLE "EyesLayout" ADD CONSTRAINT "EyesLayout_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OrderPhoto"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EyesLayout" ADD CONSTRAINT "EyesLayout_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "ItemTshirt"("id") ON DELETE SET NULL ON UPDATE CASCADE;
