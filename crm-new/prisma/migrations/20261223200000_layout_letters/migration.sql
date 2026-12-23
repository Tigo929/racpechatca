-- Редактор макета «Папа» (ПАПА / PAPA): четыре фото в буквах (просьба владельца 23.12.2026).
ALTER TABLE "EyesLayout" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'eyes';

CREATE TABLE "EyesLayoutPhoto" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "layoutId" TEXT NOT NULL,
    "file" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,

    CONSTRAINT "EyesLayoutPhoto_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EyesLayoutPhoto_layoutId_idx" ON "EyesLayoutPhoto"("layoutId");

ALTER TABLE "EyesLayoutPhoto" ADD CONSTRAINT "EyesLayoutPhoto_layoutId_fkey" FOREIGN KEY ("layoutId") REFERENCES "EyesLayout"("id") ON DELETE CASCADE ON UPDATE CASCADE;
