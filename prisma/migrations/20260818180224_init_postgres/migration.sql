-- CreateEnum
CREATE TYPE "TransactionType" AS ENUM ('income', 'expense');

-- CreateEnum
CREATE TYPE "CurrencyCode" AS ENUM ('VES', 'USD', 'EUR', 'USDT');

-- CreateTable
CREATE TABLE "Transaction" (
    "id" TEXT NOT NULL,
    "type" "TransactionType" NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "amountOriginal" DOUBLE PRECISION NOT NULL,
    "currencyOriginal" "CurrencyCode" NOT NULL,
    "rateSnapshot" TEXT NOT NULL,
    "amountVES" DOUBLE PRECISION NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "paymentMethod" TEXT,
    "receiptImage" TEXT,
    "receiptImageMime" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Transaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RateSnapshot" (
    "id" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "usdBcv" DOUBLE PRECISION NOT NULL,
    "eurBcv" DOUBLE PRECISION NOT NULL,
    "usdt" DOUBLE PRECISION,
    "source" TEXT NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RateSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Transaction_date_idx" ON "Transaction"("date");

-- CreateIndex
CREATE INDEX "Transaction_type_idx" ON "Transaction"("type");

-- CreateIndex
CREATE INDEX "Transaction_category_idx" ON "Transaction"("category");

-- CreateIndex
CREATE INDEX "Transaction_currencyOriginal_idx" ON "Transaction"("currencyOriginal");

-- CreateIndex
CREATE INDEX "RateSnapshot_fetchedAt_idx" ON "RateSnapshot"("fetchedAt");
