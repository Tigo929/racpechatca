-- Сообщение клиенту «заказ прибыл в пункт Ozon»: итог отправки и время попытки.
-- Только новые колонки; существующие данные не затрагиваются.
ALTER TABLE "OzonShipment" ADD COLUMN IF NOT EXISTS "arrivalNoticeStatus" TEXT;
ALTER TABLE "OzonShipment" ADD COLUMN IF NOT EXISTS "arrivalNoticeAt" TIMESTAMP(3);
