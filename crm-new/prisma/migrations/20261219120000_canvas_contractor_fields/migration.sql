-- Холсты: что передать подрядчику вместе с заданием (19.12.2026).
-- Куда и когда везти и сколько подрядчик сам возьмёт с клиента: часть денег
-- клиент платит нам, остаток — подрядчику при получении.
ALTER TABLE "OrderPhoto" ADD COLUMN "recipientAddress" TEXT;
ALTER TABLE "OrderPhoto" ADD COLUMN "deliveryWish" TEXT;
ALTER TABLE "OrderPhoto" ADD COLUMN "contractorCollect" INTEGER;
