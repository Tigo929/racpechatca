-- Предоплата, которую назвали клиенту в счёте. Фиксируется один раз и от
-- допов не растёт (просьба владельца 19.12.2026).
ALTER TABLE "OrderPhoto" ADD COLUMN "prepayAsked" INTEGER;
ALTER TABLE "OrderPhoto" ADD COLUMN "prepayAskedAt" TIMESTAMP(3);

-- Открытые заказы. Где сохранился текст счёта — берём сумму из него.
UPDATE "OrderPhoto" o
SET "prepayAsked" = t.asked, "prepayAskedAt" = t.at
FROM (
  SELECT "id",
         COALESCE("clientDraftAt", "clientDraftRequestedAt") AS at,
         NULLIF(regexp_replace(substring("clientDraftText" from 'предоплата 50%: ([^₽]{1,15})₽'), '[^0-9]', '', 'g'), '')::int AS asked
  FROM "OrderPhoto"
  WHERE "clientDraftText" LIKE '%предоплата 50\%:%'
    AND "status" NOT IN ('PAID', 'COMPLETED', 'CANCELLED')
) t
WHERE o."id" = t."id" AND t.asked > 0;

-- Остальные в работе: запоминаем нынешнюю половину, дальше она не поплывёт.
UPDATE "OrderPhoto"
SET "prepayAsked" = CEIL("totalOrder" / 2.0)::int,
    "prepayAskedAt" = "invoiceSentAt"
WHERE "prepayAsked" IS NULL
  AND "prepaidAmount" IS NULL
  AND "totalOrder" > 0
  AND NOT "isMarketplacePrint"
  AND "status" NOT IN ('PAID', 'COMPLETED', 'CANCELLED')
  AND ("status" <> 'LEAD' OR "invoiceSentAt" IS NOT NULL);
