-- Последний пункт Ozon и получатель клиента: подставляются в повторный заказ.
ALTER TABLE "ClientContact" ADD COLUMN "pickupPointId" TEXT,
ADD COLUMN "pickupPointNumber" TEXT,
ADD COLUMN "pickupPointAddress" TEXT,
ADD COLUMN "pickupPointSchedule" TEXT,
ADD COLUMN "recipientName" TEXT,
ADD COLUMN "recipientPhone" TEXT,
ADD COLUMN "deliveryAt" TIMESTAMP(3);
