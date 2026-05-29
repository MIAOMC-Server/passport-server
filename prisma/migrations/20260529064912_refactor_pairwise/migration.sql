/*
  Warnings:

  - You are about to drop the column `deleted_at` on the `pairwises` table. All the data in the column will be lost.
  - You are about to drop the column `mail_mask` on the `pairwises` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[profile_id,app_id]` on the table `pairwises` will be added. If there are existing duplicate values, this will fail.

*/
-- DropIndex
DROP INDEX "pairwises_mail_mask_key";

-- DropIndex
DROP INDEX "pairwises_profile_id_app_id_deleted_at_key";

-- AlterTable
ALTER TABLE "pairwises" DROP COLUMN "deleted_at",
DROP COLUMN "mail_mask";

-- CreateIndex
CREATE UNIQUE INDEX "pairwises_profile_id_app_id_key" ON "pairwises"("profile_id", "app_id");
