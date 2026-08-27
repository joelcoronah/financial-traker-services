/*
  Warnings:

  - Added the required column `rateSnapshot` to the `Debt` table without a default value. This is not possible if the table is not empty.
  - Added the required column `totalAmountOriginal` to the `Debt` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "Debt" ADD COLUMN     "minPaymentOriginal" DOUBLE PRECISION,
ADD COLUMN     "rateSnapshot" TEXT NOT NULL,
ADD COLUMN     "totalAmountOriginal" DOUBLE PRECISION NOT NULL;
