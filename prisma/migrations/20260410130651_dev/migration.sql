-- CreateTable
CREATE TABLE "SiteOptions" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,

    CONSTRAINT "SiteOptions_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "SiteOptions_key_key" ON "SiteOptions"("key");
