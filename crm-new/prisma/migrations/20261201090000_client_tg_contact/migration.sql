-- Добавление клиентов в контакты Telegram: итог и время попытки.
-- Только новые колонки; существующие данные не затрагиваются.
ALTER TABLE "ClientContact" ADD COLUMN IF NOT EXISTS "tgContactStatus" TEXT;
ALTER TABLE "ClientContact" ADD COLUMN IF NOT EXISTS "tgContactAt" TIMESTAMP(3);
