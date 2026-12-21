-- Доставка холста: точка на карте и километры за МКАД (просьба владельца 21.12.2026).
ALTER TABLE "OrderPhoto" ADD COLUMN "deliveryLat" DOUBLE PRECISION;
ALTER TABLE "OrderPhoto" ADD COLUMN "deliveryLng" DOUBLE PRECISION;
ALTER TABLE "OrderPhoto" ADD COLUMN "deliveryMkadKm" INTEGER;
