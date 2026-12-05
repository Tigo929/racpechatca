-- «Заказ готов» клиенту MAX: когда и с каким итогом отправлено вручную.
ALTER TABLE "OrderPhoto" ADD COLUMN "clientReadyNotifiedAt" TIMESTAMP(3),
ADD COLUMN "clientReadyStatus" TEXT;
