-- «Заказ отгружен» клиенту и плановая дата доставки Ozon (07.12.2026).
ALTER TABLE "OzonShipment" ADD COLUMN "plannedDeliveryAt" TIMESTAMP(3),
ADD COLUMN "shippedNoticeStatus" TEXT,
ADD COLUMN "shippedNoticeAt" TIMESTAMP(3);

-- Плановая дата уже лежит в последнем ответе Ozon по отправлению.
UPDATE "OzonShipment"
SET "plannedDeliveryAt" = (("raw"::jsonb ->> 'delivery_at')::timestamptz AT TIME ZONE 'UTC')
WHERE ("raw"::jsonb ->> 'delivery_at') ~ '^\d{4}-\d{2}-\d{2}T';

-- Посылкам, которые уехали до запуска, «отгружен» не шлём: о них клиент уже
-- знает от владельца, а пачка сообщений разом в день выкладки — лишнее.
UPDATE "OzonShipment"
SET "shippedNoticeStatus" = 'before_launch', "shippedNoticeAt" = NOW()
WHERE "shippedAt" IS NOT NULL;
