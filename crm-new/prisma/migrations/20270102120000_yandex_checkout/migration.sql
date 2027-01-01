-- Заказы с кнопки «Купить» в Яндексе (просьба 02.01.2027).
CREATE TABLE "YandexCheckout" (
    "sessionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "lead" JSONB,
    "items" JSONB NOT NULL,
    "yandexOrderId" TEXT,
    "yandexOrderNumber" INTEGER,
    "paymentMethod" TEXT,
    "orderId" TEXT,
    "placedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),

    CONSTRAINT "YandexCheckout_pkey" PRIMARY KEY ("sessionId")
);

CREATE UNIQUE INDEX "YandexCheckout_yandexOrderId_key" ON "YandexCheckout"("yandexOrderId");
