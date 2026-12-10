-- Задание фотопечатнику-подрядчику: текст и файлы, greeter отправляет в личку.

CREATE TABLE "PrinterTask" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "orderId" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "files" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "PrinterTask_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PrinterTask_status_idx" ON "PrinterTask"("status");
CREATE INDEX "PrinterTask_orderId_idx" ON "PrinterTask"("orderId");

ALTER TABLE "PrinterTask" ADD CONSTRAINT "PrinterTask_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OrderPhoto"("id") ON DELETE CASCADE ON UPDATE CASCADE;
