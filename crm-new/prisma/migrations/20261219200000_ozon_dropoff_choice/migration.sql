-- Пункт сдачи посылки Ozon, выбранный в карточке. Пусто — обычный для товара.
ALTER TABLE "OrderPhoto" ADD COLUMN "ozonDropoff" TEXT;
