-- 1. SubjectType 重命名
ALTER TYPE "SubjectType" RENAME VALUE 'USER' TO 'user';
ALTER TYPE "SubjectType" RENAME VALUE 'PROFILE' TO 'profile';

-- 2. UserStatus 重命名
ALTER TYPE "UserStatus" RENAME VALUE 'ACTIVE' TO 'active';
ALTER TYPE "UserStatus" RENAME VALUE 'INACTIVE' TO 'inactive';
ALTER TYPE "UserStatus" RENAME VALUE 'SUSPENDED' TO 'suspended';
ALTER TYPE "UserStatus" RENAME VALUE 'BANNED' TO 'banned';

-- 3. UserGlobalRole 重命名
ALTER TYPE "UserGlobalRole" RENAME VALUE 'MEMBER' TO 'member';
ALTER TYPE "UserGlobalRole" RENAME VALUE 'MODERATOR' TO 'moderator';
ALTER TYPE "UserGlobalRole" RENAME VALUE 'STAFF' TO 'staff';
ALTER TYPE "UserGlobalRole" RENAME VALUE 'OWNER' TO 'owner';

-- 4. PlayerRole 重命名
ALTER TYPE "PlayerRole" RENAME VALUE 'MEMBER' TO 'member';
ALTER TYPE "PlayerRole" RENAME VALUE 'MODERATOR' TO 'moderator';
ALTER TYPE "PlayerRole" RENAME VALUE 'STAFF' TO 'staff';
ALTER TYPE "PlayerRole" RENAME VALUE 'OWNER' TO 'owner';

-- 5. AppStatus 重命名
ALTER TYPE "AppStatus" RENAME VALUE 'ACTIVE' TO 'active';
ALTER TYPE "AppStatus" RENAME VALUE 'INACTIVE' TO 'inactive';
ALTER TYPE "AppStatus" RENAME VALUE 'SUSPENDED' TO 'suspended';
ALTER TYPE "AppStatus" RENAME VALUE 'DELETED' TO 'deleted';

-- 6. ProfileStatus 重命名
ALTER TYPE "ProfileStatus" RENAME VALUE 'ACTIVE' TO 'active';
ALTER TYPE "ProfileStatus" RENAME VALUE 'INACTIVE' TO 'inactive';
ALTER TYPE "ProfileStatus" RENAME VALUE 'SUSPENDED' TO 'suspended';
ALTER TYPE "ProfileStatus" RENAME VALUE 'BANNED' TO 'banned';

-- 7. 在 pairwises 表增加 subject_type 列（存量历史数据安全赋予 'profile'）
ALTER TABLE "pairwises" ADD COLUMN "subject_type" "SubjectType" NOT NULL DEFAULT 'profile';

-- 8. 修改 SubjectType 不设置默认值，避免在未来新增枚举值时出现问题
ALTER TABLE "pairwises" ALTER COLUMN "subject_type" DROP DEFAULT;
ALTER TABLE "apps" ALTER COLUMN "subject_type" DROP DEFAULT;

ALTER TABLE "apps" ALTER COLUMN "scopes" SET DEFAULT ARRAY['passport:identity:none']::TEXT[];
UPDATE "apps" SET "scopes" = ARRAY['passport:identity:none']::TEXT[];