-- CreateTable
CREATE TABLE "block_translations" (
    "id" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "chapterId" TEXT NOT NULL,
    "blockId" INTEGER NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'te-IN',
    "script" TEXT NOT NULL DEFAULT 'roman',
    "translatedText" TEXT NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'sarvam',
    "model" TEXT NOT NULL DEFAULT 'mayura:v1',
    "promptVersion" TEXT NOT NULL DEFAULT 'v1-modern-colloquial-roman',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "block_translations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "novel_translation_jobs" (
    "id" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'te-IN',
    "script" TEXT NOT NULL DEFAULT 'roman',
    "promptVersion" TEXT NOT NULL DEFAULT 'v1-modern-colloquial-roman',
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "totalChapters" INTEGER NOT NULL DEFAULT 0,
    "completedChapters" INTEGER NOT NULL DEFAULT 0,
    "failedChapters" INTEGER NOT NULL DEFAULT 0,
    "totalBlocks" INTEGER NOT NULL DEFAULT 0,
    "translatedBlocks" INTEGER NOT NULL DEFAULT 0,
    "lockedBy" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastError" TEXT,

    CONSTRAINT "novel_translation_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chapter_translation_tasks" (
    "id" TEXT NOT NULL,
    "jobId" TEXT,
    "bookId" TEXT NOT NULL,
    "chapterId" TEXT NOT NULL,
    "chapterIndex" INTEGER NOT NULL DEFAULT 0,
    "language" TEXT NOT NULL DEFAULT 'te-IN',
    "script" TEXT NOT NULL DEFAULT 'roman',
    "promptVersion" TEXT NOT NULL DEFAULT 'v1-modern-colloquial-roman',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "totalBlocks" INTEGER NOT NULL DEFAULT 0,
    "totalBatches" INTEGER NOT NULL DEFAULT 0,
    "completedBatches" INTEGER NOT NULL DEFAULT 0,
    "translatedBlocks" INTEGER NOT NULL DEFAULT 0,
    "failedBatches" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedBy" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chapter_translation_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "translation_batches" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "batchIndex" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "blockIds" JSONB NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedBy" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "lastError" TEXT,
    "completedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "translation_batches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "block_translations_bookId_blockId_language_script_promptVer_key" ON "block_translations"("bookId", "blockId", "language", "script", "promptVersion");

-- CreateIndex
CREATE INDEX "block_translations_bookId_language_script_promptVersion_idx" ON "block_translations"("bookId", "language", "script", "promptVersion");

-- CreateIndex
CREATE INDEX "block_translations_chapterId_idx" ON "block_translations"("chapterId");

-- CreateIndex
CREATE INDEX "novel_translation_jobs_bookId_status_idx" ON "novel_translation_jobs"("bookId", "status");

-- CreateIndex
CREATE INDEX "novel_translation_jobs_status_leaseExpiresAt_idx" ON "novel_translation_jobs"("status", "leaseExpiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "chapter_translation_tasks_jobId_chapterId_key" ON "chapter_translation_tasks"("jobId", "chapterId");

-- CreateIndex
CREATE INDEX "chapter_translation_tasks_chapterId_language_script_promptVer_idx" ON "chapter_translation_tasks"("chapterId", "language", "script", "promptVersion");

-- CreateIndex
CREATE INDEX "chapter_translation_tasks_jobId_chapterIndex_idx" ON "chapter_translation_tasks"("jobId", "chapterIndex");

-- CreateIndex
CREATE INDEX "chapter_translation_tasks_status_leaseExpiresAt_idx" ON "chapter_translation_tasks"("status", "leaseExpiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "translation_batches_taskId_batchIndex_key" ON "translation_batches"("taskId", "batchIndex");

-- CreateIndex
CREATE INDEX "translation_batches_taskId_status_idx" ON "translation_batches"("taskId", "status");

-- CreateIndex
CREATE INDEX "translation_batches_status_leaseExpiresAt_idx" ON "translation_batches"("status", "leaseExpiresAt");

-- AddForeignKey
ALTER TABLE "block_translations" ADD CONSTRAINT "block_translations_bookId_fkey" FOREIGN KEY ("bookId") REFERENCES "books"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "novel_translation_jobs" ADD CONSTRAINT "novel_translation_jobs_bookId_fkey" FOREIGN KEY ("bookId") REFERENCES "books"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chapter_translation_tasks" ADD CONSTRAINT "chapter_translation_tasks_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "novel_translation_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chapter_translation_tasks" ADD CONSTRAINT "chapter_translation_tasks_chapterId_fkey" FOREIGN KEY ("chapterId") REFERENCES "books"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "translation_batches" ADD CONSTRAINT "translation_batches_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "chapter_translation_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
