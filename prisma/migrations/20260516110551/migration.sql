/*
  Warnings:

  - The values [ADMIN,SUPER_ADMIN] on the enum `PlayerRole` will be removed. If these variants are still used in the database, this will fail.
  - The values [ADMIN,GLOBAL_ADMIN] on the enum `UserGlobalRole` will be removed. If these variants are still used in the database, this will fail.
  - You are about to drop the column `player_id` on the `audit_logs` table. All the data in the column will be lost.
  - The primary key for the `players` table will be changed. If it partially fails, the table could be left without primary key constraint.
  - You are about to drop the column `deleted_at` on the `players` table. All the data in the column will be lost.
  - You are about to drop the column `is_primary` on the `players` table. All the data in the column will be lost.
  - You are about to drop the column `user_id` on the `players` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[uuid]` on the table `players` will be added. If there are existing duplicate values, this will fail.
  - The required column `id` was added to the `players` table with a prisma-level default value. This is not possible if the table is not empty. Please add this column as optional, then populate it before making it required.

*/
-- CreateEnum
CREATE TYPE "AppStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'SUSPENDED', 'DELETED');

-- CreateEnum
CREATE TYPE "ProfileStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'SUSPENDED', 'BANNED');

-- AlterEnum
BEGIN;
CREATE TYPE "PlayerRole_new" AS ENUM ('MEMBER', 'MODERATOR', 'STAFF', 'OWNER');
ALTER TABLE "public"."players" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "players" ALTER COLUMN "role" TYPE "PlayerRole_new" USING ("role"::text::"PlayerRole_new");
ALTER TYPE "PlayerRole" RENAME TO "PlayerRole_old";
ALTER TYPE "PlayerRole_new" RENAME TO "PlayerRole";
DROP TYPE "public"."PlayerRole_old";
ALTER TABLE "players" ALTER COLUMN "role" SET DEFAULT 'MEMBER';
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "UserGlobalRole_new" AS ENUM ('MEMBER', 'MODERATOR', 'STAFF', 'OWNER');
ALTER TABLE "public"."users" ALTER COLUMN "global_role" DROP DEFAULT;
ALTER TABLE "users" ALTER COLUMN "global_role" TYPE "UserGlobalRole_new" USING ("global_role"::text::"UserGlobalRole_new");
ALTER TYPE "UserGlobalRole" RENAME TO "UserGlobalRole_old";
ALTER TYPE "UserGlobalRole_new" RENAME TO "UserGlobalRole";
DROP TYPE "public"."UserGlobalRole_old";
ALTER TABLE "users" ALTER COLUMN "global_role" SET DEFAULT 'MEMBER';
COMMIT;

-- DropForeignKey
ALTER TABLE "audit_logs" DROP CONSTRAINT "audit_logs_player_id_fkey";

-- DropForeignKey
ALTER TABLE "audit_logs" DROP CONSTRAINT "audit_logs_user_id_fkey";

-- DropForeignKey
ALTER TABLE "players" DROP CONSTRAINT "players_user_id_fkey";

-- DropIndex
DROP INDEX "idx_player_user_id";

-- AlterTable
ALTER TABLE "audit_logs" DROP COLUMN "player_id",
ADD COLUMN     "profile_id" TEXT,
ADD COLUMN     "request_id" TEXT;

-- AlterTable
ALTER TABLE "players" DROP CONSTRAINT "players_pkey",
DROP COLUMN "deleted_at",
DROP COLUMN "is_primary",
DROP COLUMN "user_id",
ADD COLUMN     "id" TEXT NOT NULL,
ADD CONSTRAINT "players_pkey" PRIMARY KEY ("id");

-- DropEnum
DROP TYPE "SessionStatus";

-- CreateTable
CREATE TABLE "security_audit_logs" (
    "id" SERIAL NOT NULL,
    "action" TEXT NOT NULL,
    "details" JSONB,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "request_id" TEXT,

    CONSTRAINT "security_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "apps" (
    "status" "AppStatus" NOT NULL DEFAULT 'ACTIVE',
    "id" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "name" TEXT NOT NULL,
    "description" TEXT,
    "app_icon" TEXT,
    "app_url" TEXT,
    "options" JSONB NOT NULL DEFAULT '{"is_internal":false,"pairwise": {"enabled": true, "mail_mask": true}, "required_scopes": [], "smtp_domains":[]}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "owner_id" TEXT,

    CONSTRAINT "apps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "profiles" (
    "id" TEXT NOT NULL,
    "status" "ProfileStatus" NOT NULL DEFAULT 'ACTIVE',
    "status_reason" TEXT,
    "user_id" TEXT NOT NULL,
    "player_id" TEXT,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site_options" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,

    CONSTRAINT "site_options_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "user_authorized_apps" (
    "user_id" TEXT NOT NULL,
    "app_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_authorized_apps_pkey" PRIMARY KEY ("user_id","app_id")
);

-- CreateTable
CREATE TABLE "profile_authorized_apps" (
    "profile_id" TEXT NOT NULL,
    "app_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "profile_authorized_apps_pkey" PRIMARY KEY ("profile_id","app_id")
);

-- CreateTable
CREATE TABLE "pairwises" (
    "id" TEXT NOT NULL,
    "profile_id" TEXT NOT NULL,
    "app_id" TEXT NOT NULL,
    "mail_mask" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "pairwises_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "apps_secret_key" ON "apps"("secret");

-- CreateIndex
CREATE UNIQUE INDEX "apps_name_key" ON "apps"("name");

-- CreateIndex
CREATE INDEX "idx_app_name" ON "apps"("name");

-- CreateIndex
CREATE UNIQUE INDEX "profiles_player_id_key" ON "profiles"("player_id");

-- CreateIndex
CREATE INDEX "idx_user_authorized_app_user_id" ON "user_authorized_apps"("user_id");

-- CreateIndex
CREATE INDEX "idx_user_authorized_app_app_id" ON "user_authorized_apps"("app_id");

-- CreateIndex
CREATE INDEX "idx_profile_authorized_app_profile_id" ON "profile_authorized_apps"("profile_id");

-- CreateIndex
CREATE INDEX "idx_profile_authorized_app_app_id" ON "profile_authorized_apps"("app_id");

-- CreateIndex
CREATE UNIQUE INDEX "pairwises_mail_mask_key" ON "pairwises"("mail_mask");

-- CreateIndex
CREATE UNIQUE INDEX "pairwises_profile_id_app_id_deleted_at_key" ON "pairwises"("profile_id", "app_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "players_uuid_key" ON "players"("uuid");

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "apps" ADD CONSTRAINT "apps_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_authorized_apps" ADD CONSTRAINT "user_authorized_apps_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_authorized_apps" ADD CONSTRAINT "user_authorized_apps_app_id_fkey" FOREIGN KEY ("app_id") REFERENCES "apps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "profile_authorized_apps" ADD CONSTRAINT "profile_authorized_apps_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "profile_authorized_apps" ADD CONSTRAINT "profile_authorized_apps_app_id_fkey" FOREIGN KEY ("app_id") REFERENCES "apps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pairwises" ADD CONSTRAINT "pairwises_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pairwises" ADD CONSTRAINT "pairwises_app_id_fkey" FOREIGN KEY ("app_id") REFERENCES "apps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
