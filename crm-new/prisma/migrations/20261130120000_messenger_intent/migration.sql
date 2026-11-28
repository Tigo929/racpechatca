-- Коды нажатий «Написать в мессенджер» на сайте (атрибуция заказов из переписки).
-- Новая таблица; существующие данные не затрагиваются.
CREATE TABLE IF NOT EXISTS "MessengerIntent" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "code" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "product" TEXT NOT NULL DEFAULT '',
    "yandexClientId" TEXT,
    "yclid" TEXT,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "utmContent" TEXT,
    "utmTerm" TEXT,
    "conversionPageUrl" TEXT,
    "firstTouchUrl" TEXT,
    "orderId" TEXT,
    "linkedAt" TIMESTAMP(3),
    CONSTRAINT "MessengerIntent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "MessengerIntent_code_key" ON "MessengerIntent"("code");
CREATE INDEX IF NOT EXISTS "MessengerIntent_createdAt_idx" ON "MessengerIntent"("createdAt");
CREATE INDEX IF NOT EXISTS "MessengerIntent_orderId_idx" ON "MessengerIntent"("orderId");
