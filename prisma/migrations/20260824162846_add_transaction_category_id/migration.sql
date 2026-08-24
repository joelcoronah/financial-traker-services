-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "categoryId" TEXT;

-- Backfill: resuelve categoryId para filas existentes por (category, type)
-- contra la Category vigente hoy. Es un best-effort único, hecho una sola
-- vez aquí — de ahí en adelante categoryId se congela en create/update
-- (ver TransactionsService), así que una futura renombrada de categoría no
-- vuelve a romper este vínculo.
UPDATE "Transaction" t
SET "categoryId" = c.id
FROM "Category" c
WHERE c.name = t.category AND c.type = t.type;

-- CreateIndex
CREATE INDEX "Transaction_categoryId_idx" ON "Transaction"("categoryId");
