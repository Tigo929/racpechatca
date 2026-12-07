-- «Карусель» цен Ozon: настройки кабинета, группы моделей и планы на день.
-- В кабинете Ozon ничего не меняется, пока план не применён.

CREATE TABLE "OzonCarouselSettings" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "marketplaceAccountId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "autoApply" BOOLEAN NOT NULL DEFAULT false,
    "floorPrice" INTEGER NOT NULL DEFAULT 2490,
    "restPrice" INTEGER NOT NULL DEFAULT 4290,
    "targetNet" INTEGER NOT NULL DEFAULT 400,
    "groupCount" INTEGER NOT NULL DEFAULT 3,
    "minEntryBoost" INTEGER NOT NULL DEFAULT 30,
    "variableBasisPoints" INTEGER NOT NULL DEFAULT 6400,
    "fixedCost" INTEGER NOT NULL DEFAULT 623,
    "excludedPrefixes" TEXT NOT NULL DEFAULT 'papa,папа,eyes,customer',
    "activeGroup" INTEGER NOT NULL DEFAULT 1,
    "activeSince" TIMESTAMP(3),

    CONSTRAINT "OzonCarouselSettings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OzonCarouselSettings_marketplaceAccountId_key"
    ON "OzonCarouselSettings"("marketplaceAccountId");

ALTER TABLE "OzonCarouselSettings"
    ADD CONSTRAINT "OzonCarouselSettings_marketplaceAccountId_fkey"
    FOREIGN KEY ("marketplaceAccountId") REFERENCES "MarketplaceAccount"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "OzonCarouselModel" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settingsId" TEXT NOT NULL,
    "modelKey" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "groupNo" INTEGER NOT NULL,

    CONSTRAINT "OzonCarouselModel_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OzonCarouselModel_settingsId_modelKey_key"
    ON "OzonCarouselModel"("settingsId", "modelKey");

ALTER TABLE "OzonCarouselModel"
    ADD CONSTRAINT "OzonCarouselModel_settingsId_fkey"
    FOREIGN KEY ("settingsId") REFERENCES "OzonCarouselSettings"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "OzonCarouselPlan" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settingsId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "activeGroup" INTEGER NOT NULL,
    "summary" JSONB NOT NULL,
    "items" JSONB NOT NULL,
    "snapshot" JSONB NOT NULL,
    "appliedAt" TIMESTAMP(3),
    "appliedBy" TEXT,
    "result" JSONB,

    CONSTRAINT "OzonCarouselPlan_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OzonCarouselPlan_settingsId_day_idx"
    ON "OzonCarouselPlan"("settingsId", "day");

ALTER TABLE "OzonCarouselPlan"
    ADD CONSTRAINT "OzonCarouselPlan_settingsId_fkey"
    FOREIGN KEY ("settingsId") REFERENCES "OzonCarouselSettings"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
