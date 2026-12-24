-- Беседа с подрядчиком по холстам: бот шлёт заказы, подрядчик отмечает
-- кнопками «Готов», «Доставлен» и кто получил деньги (просьба владельца 24.12.2026).
ALTER TABLE "PrinterTask" ADD COLUMN "channel" TEXT NOT NULL DEFAULT 'direct';
ALTER TABLE "PrinterTask" ADD COLUMN "collect" INTEGER;

CREATE TABLE "ContractorChat" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "chatId" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "mode" TEXT NOT NULL DEFAULT 'OFF',
    "topicOrders" INTEGER,
    "topicPhotos" INTEGER,
    "topicDelivery" INTEGER,
    "topicMoney" INTEGER,

    CONSTRAINT "ContractorChat_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ContractorChat_chatId_key" ON "ContractorChat"("chatId");

CREATE TABLE "ContractorBill" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "chatId" TEXT NOT NULL,
    "messageId" INTEGER NOT NULL,
    "shownHash" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "total" INTEGER,
    "paidAt" TIMESTAMP(3),
    "paidBy" TEXT,

    CONSTRAINT "ContractorBill_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ContractorBill_chatId_status_idx" ON "ContractorBill"("chatId", "status");

CREATE TABLE "ContractorDeal" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "orderId" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "messageId" INTEGER NOT NULL,
    "test" BOOLEAN NOT NULL DEFAULT false,
    "testCollect" INTEGER,
    "text" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "shownHash" TEXT NOT NULL DEFAULT '',
    "shownCollect" INTEGER,
    "shownCancelled" BOOLEAN NOT NULL DEFAULT false,
    "readyAt" TIMESTAMP(3),
    "readyBy" TEXT,
    "deliveredAt" TIMESTAMP(3),
    "deliveredBy" TEXT,
    "paidTo" TEXT,
    "paidAmount" INTEGER,
    "paidAt" TIMESTAMP(3),
    "paidBy" TEXT,
    "askMessageId" INTEGER,
    "photoHeaderId" INTEGER,
    "photoMessageId" INTEGER,
    "photoCount" INTEGER NOT NULL DEFAULT 0,
    "deliveryCost" INTEGER,
    "billId" TEXT,
    "billAmount" INTEGER,

    CONSTRAINT "ContractorDeal_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ContractorDeal_orderId_key" ON "ContractorDeal"("orderId");
CREATE INDEX "ContractorDeal_active_idx" ON "ContractorDeal"("active");
CREATE INDEX "ContractorDeal_chatId_idx" ON "ContractorDeal"("chatId");
CREATE INDEX "ContractorDeal_billId_idx" ON "ContractorDeal"("billId");
ALTER TABLE "ContractorDeal" ADD CONSTRAINT "ContractorDeal_billId_fkey" FOREIGN KEY ("billId") REFERENCES "ContractorBill"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ContractorDeal" ADD CONSTRAINT "ContractorDeal_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OrderPhoto"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ContractorDealEvent" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "orderId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "amount" INTEGER,
    "by" TEXT NOT NULL,
    "test" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ContractorDealEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ContractorDealEvent_orderId_createdAt_idx" ON "ContractorDealEvent"("orderId", "createdAt");
ALTER TABLE "ContractorDealEvent" ADD CONSTRAINT "ContractorDealEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OrderPhoto"("id") ON DELETE CASCADE ON UPDATE CASCADE;
