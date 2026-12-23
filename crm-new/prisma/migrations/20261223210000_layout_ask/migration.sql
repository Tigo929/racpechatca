-- Кнопка «Запросить данные» у макетов «Глаза» и «Папа»: сообщение клиенту в Telegram
-- со списком нужного по порядку (просьба владельца 23.12.2026).
CREATE TABLE "LayoutAsk" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "LayoutAsk_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LayoutAsk_status_idx" ON "LayoutAsk"("status");

CREATE INDEX "LayoutAsk_orderId_idx" ON "LayoutAsk"("orderId");

ALTER TABLE "LayoutAsk" ADD CONSTRAINT "LayoutAsk_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OrderPhoto"("id") ON DELETE CASCADE ON UPDATE CASCADE;
