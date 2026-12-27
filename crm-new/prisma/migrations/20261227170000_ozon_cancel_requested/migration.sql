-- Отмена отправлена в Ozon, но ещё не подтверждена: когда попросили.
ALTER TABLE "OzonShipment" ADD COLUMN "cancelRequestedAt" TIMESTAMP(3);
