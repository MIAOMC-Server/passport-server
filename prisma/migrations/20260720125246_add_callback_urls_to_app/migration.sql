-- AlterTable
ALTER TABLE "apps" ADD COLUMN     "callback_urls" TEXT[] DEFAULT ARRAY[]::TEXT[];
