-- Вид лака на холсте: по умолчанию глянцевый, матовый отмечают отдельно.
ALTER TABLE "ItemCanvas" ADD COLUMN "varnishMatte" BOOLEAN NOT NULL DEFAULT false;
