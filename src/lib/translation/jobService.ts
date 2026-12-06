import crypto from 'crypto';
import { prisma } from '../prisma';
import {
  LEASE_DURATION_MS,
  SARVAM_MODEL,
  SARVAM_OUTPUT_SCRIPT,
  SARVAM_PROVIDER,
  SARVAM_TARGET_LANGUAGE,
  TRANSLATION_PROMPT_VERSION,
} from './constants';
import { createSafeBatches, hashBlockSource, translateBlockBatch } from './batcher';
import { getChapterTranslationSnapshot, loadBookBlocks, resolveNovelChapters } from './chapterBlocks';
import { SarvamApiError, SarvamTranslateFn, translateWithSarvam } from './sarvamClient';

export function sanitizeTranslationError(err: unknown): string {
  if (err instanceof SarvamApiError) {
    return err.message;
  }
  const raw = err instanceof Error ? err.message : 'Translation failed due to an unexpected error.';
  // Strip any accidental key-like substrings
  return raw.replace(/sk_[a-zA-Z0-9_-]+/g, '[REDACTED]').slice(0, 300);
}

/**
 * Translates missing or outdated blocks of a single chapter synchronously (batch-by-batch),
 * persisting every successful batch immediately to PostgreSQL.
 * Prevents duplicate concurrent translations for the same chapter using an atomic DB lease.
 */
export async function translateSingleChapter(
  chapterId: string,
  options?: {
    regenerate?: boolean;
    translateFn?: SarvamTranslateFn;
  }
) {
  const snapshot = await getChapterTranslationSnapshot(chapterId);
  if (!snapshot) {
    return { notFound: true as const };
  }

  const regenerate = Boolean(options?.regenerate);
  const translateFn = options?.translateFn ?? translateWithSarvam;

  if (!regenerate && snapshot.isComplete) {
    return {
      notFound: false as const,
      alreadyCompleted: true,
      inProgress: false,
      status: 'COMPLETED' as const,
      totalBlocks: snapshot.totalBlocks,
      translatedCount: snapshot.translatedCount,
      translations: snapshot.translations,
    };
  }

  const blocksToTranslate = regenerate ? snapshot.blocks : snapshot.missingBlocks;
  const batches = createSafeBatches(blocksToTranslate);
  const now = new Date();
  const leaseExpiresAt = new Date(now.getTime() + LEASE_DURATION_MS);
  const workerId = `chapter-api-${crypto.randomUUID()}`;

  // Prevent duplicate concurrent translation jobs for the same chapter
  const activeTask = await prisma.chapterTranslationTask.findFirst({
    where: {
      chapterId,
      language: SARVAM_TARGET_LANGUAGE,
      script: SARVAM_OUTPUT_SCRIPT,
      promptVersion: TRANSLATION_PROMPT_VERSION,
      status: 'PROCESSING',
      leaseExpiresAt: { gt: now },
    },
  });

  if (activeTask) {
    return {
      notFound: false as const,
      alreadyCompleted: false,
      inProgress: true,
      status: 'PROCESSING' as const,
      totalBlocks: snapshot.totalBlocks,
      translatedCount: snapshot.translatedCount,
      translations: snapshot.translations,
    };
  }

  const rootBookId = snapshot.book.parentId || snapshot.book.id;
  const task = await prisma.chapterTranslationTask.create({
    data: {
      jobId: null,
      bookId: rootBookId,
      chapterId,
      chapterIndex: snapshot.book.chapterIndex ?? 0,
      language: SARVAM_TARGET_LANGUAGE,
      script: SARVAM_OUTPUT_SCRIPT,
      promptVersion: TRANSLATION_PROMPT_VERSION,
      status: 'PROCESSING',
      totalBlocks: snapshot.totalBlocks,
      totalBatches: batches.length,
      completedBatches: 0,
      translatedBlocks: regenerate ? 0 : snapshot.translatedCount,
      failedBatches: 0,
      attempts: 1,
      lockedBy: workerId,
      leaseExpiresAt,
    },
  });

  let completedBatches = 0;
  let failedBatches = 0;
  let lastError: string | null = null;

  for (const batch of batches) {
    try {
      // Refresh lease before each batch
      await prisma.chapterTranslationTask.update({
        where: { id: task.id },
        data: { leaseExpiresAt: new Date(Date.now() + LEASE_DURATION_MS) },
      });

      const translatedMap = await translateBlockBatch(batch.blocks, translateFn);

      // Persist every successful batch immediately
      await prisma.$transaction(
        batch.blocks.map((block) => {
          const translatedText = translatedMap.get(block.id) ?? '';
          const sourceHash = hashBlockSource(block);
          return prisma.blockTranslation.upsert({
            where: {
              bookId_blockId_language_script_promptVersion: {
                bookId: chapterId,
                blockId: block.id,
                language: SARVAM_TARGET_LANGUAGE,
                script: SARVAM_OUTPUT_SCRIPT,
                promptVersion: TRANSLATION_PROMPT_VERSION,
              },
            },
            create: {
              bookId: chapterId,
              chapterId,
              blockId: block.id,
              language: SARVAM_TARGET_LANGUAGE,
              script: SARVAM_OUTPUT_SCRIPT,
              translatedText,
              sourceHash,
              provider: SARVAM_PROVIDER,
              model: SARVAM_MODEL,
              promptVersion: TRANSLATION_PROMPT_VERSION,
            },
            update: {
              translatedText,
              sourceHash,
              provider: SARVAM_PROVIDER,
              model: SARVAM_MODEL,
            },
          });
        })
      );

      completedBatches++;
    } catch (err: unknown) {
      failedBatches++;
      lastError = sanitizeTranslationError(err);
    }
  }

  const updatedSnapshot = await getChapterTranslationSnapshot(chapterId);
  const finalTranslatedCount = updatedSnapshot?.translatedCount ?? snapshot.translatedCount;
  const isComplete = updatedSnapshot?.isComplete ?? false;

  const finalTaskStatus = isComplete
    ? 'COMPLETED'
    : finalTranslatedCount > 0
    ? 'PARTIALLY_TRANSLATED'
    : 'FAILED';

  await prisma.chapterTranslationTask.update({
    where: { id: task.id },
    data: {
      status: finalTaskStatus,
      completedBatches,
      failedBatches,
      translatedBlocks: finalTranslatedCount,
      lastError,
      lockedBy: null,
      leaseExpiresAt: null,
    },
  });

  return {
    notFound: false as const,
    alreadyCompleted: false,
    inProgress: false,
    status: updatedSnapshot?.status ?? finalTaskStatus,
    totalBlocks: snapshot.totalBlocks,
    translatedCount: finalTranslatedCount,
    translations: updatedSnapshot?.translations ?? snapshot.translations,
    lastError,
  };
}

/**
 * Creates a persistent NovelTranslationJob or resumes/returns an existing one.
 * Never deletes already-completed BlockTranslation rows.
 */
export async function createOrResumeNovelJob(
  anyBookId: string,
  options?: { regenerate?: boolean }
) {
  const resolved = await resolveNovelChapters(anyBookId);
  if (!resolved) {
    return { notFound: true as const };
  }

  const { rootBook, chapters } = resolved;
  const regenerate = Boolean(options?.regenerate);

  // Check for an existing job for this novel
  const existingJob = await prisma.novelTranslationJob.findFirst({
    where: {
      bookId: rootBook.id,
      language: SARVAM_TARGET_LANGUAGE,
      script: SARVAM_OUTPUT_SCRIPT,
      promptVersion: TRANSLATION_PROMPT_VERSION,
      status: {
        in: ['QUEUED', 'PROCESSING', 'PAUSED', 'PARTIALLY_COMPLETED', 'FAILED'],
      },
    },
    orderBy: { createdAt: 'desc' },
    include: {
      tasks: {
        orderBy: { chapterIndex: 'asc' },
      },
    },
  });

  if (existingJob && !regenerate) {
    // If already QUEUED or PROCESSING, return without creating a duplicate
    if (existingJob.status === 'QUEUED' || existingJob.status === 'PROCESSING') {
      return {
        notFound: false as const,
        created: false,
        resumed: false,
        job: existingJob,
      };
    }

    // Resume PAUSED / PARTIALLY_COMPLETED / FAILED job without retranslating completed batches
    await prisma.$transaction([
      prisma.translationBatch.updateMany({
        where: {
          task: { jobId: existingJob.id },
          status: { in: ['FAILED', 'PROCESSING'] },
        },
        data: {
          status: 'PENDING',
          lockedBy: null,
          leaseExpiresAt: null,
          lastError: null,
        },
      }),
      prisma.chapterTranslationTask.updateMany({
        where: {
          jobId: existingJob.id,
          status: { in: ['FAILED', 'PARTIALLY_TRANSLATED', 'PROCESSING'] },
        },
        data: {
          status: 'PENDING',
          failedBatches: 0,
          lockedBy: null,
          leaseExpiresAt: null,
          lastError: null,
        },
      }),
      prisma.novelTranslationJob.update({
        where: { id: existingJob.id },
        data: {
          status: 'QUEUED',
          failedChapters: 0,
          lockedBy: null,
          leaseExpiresAt: null,
          lastError: null,
          completedAt: null,
        },
      }),
    ]);

    const resumedJob = await prisma.novelTranslationJob.findUnique({
      where: { id: existingJob.id },
      include: { tasks: { orderBy: { chapterIndex: 'asc' } } },
    });

    return {
      notFound: false as const,
      created: false,
      resumed: true,
      job: resumedJob!,
    };
  }

  // Create a fresh NovelTranslationJob with ChapterTranslationTasks and TranslationBatches
  let totalBlocks = 0;
  let alreadyTranslatedBlocks = 0;
  let completedChapters = 0;

  const chapterPlans: Array<{
    chapterId: string;
    chapterIndex: number;
    totalBlocks: number;
    translatedCount: number;
    batches: ReturnType<typeof createSafeBatches>;
  }> = [];

  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const snap = await getChapterTranslationSnapshot(ch.id);
    const blocks = snap?.blocks ?? (await loadBookBlocks(ch.id))?.blocks ?? [];
    const missing = regenerate ? blocks : snap?.missingBlocks ?? blocks;
    const batches = createSafeBatches(missing);

    totalBlocks += blocks.length;
    const doneInChapter = regenerate ? 0 : snap?.translatedCount ?? 0;
    alreadyTranslatedBlocks += doneInChapter;
    if (batches.length === 0 && blocks.length > 0) {
      completedChapters++;
    }

    chapterPlans.push({
      chapterId: ch.id,
      chapterIndex: ch.chapterIndex ?? i,
      totalBlocks: blocks.length,
      translatedCount: doneInChapter,
      batches,
    });
  }

  const allAlreadyDone = completedChapters === chapters.length && totalBlocks > 0;

  const job = await prisma.novelTranslationJob.create({
    data: {
      bookId: rootBook.id,
      language: SARVAM_TARGET_LANGUAGE,
      script: SARVAM_OUTPUT_SCRIPT,
      promptVersion: TRANSLATION_PROMPT_VERSION,
      status: allAlreadyDone ? 'COMPLETED' : 'QUEUED',
      totalChapters: chapters.length,
      completedChapters,
      failedChapters: 0,
      totalBlocks,
      translatedBlocks: alreadyTranslatedBlocks,
      completedAt: allAlreadyDone ? new Date() : null,
      tasks: {
        create: chapterPlans.map((plan) => ({
          bookId: rootBook.id,
          chapterId: plan.chapterId,
          chapterIndex: plan.chapterIndex,
          language: SARVAM_TARGET_LANGUAGE,
          script: SARVAM_OUTPUT_SCRIPT,
          promptVersion: TRANSLATION_PROMPT_VERSION,
          status: plan.batches.length === 0 ? 'COMPLETED' : 'PENDING',
          totalBlocks: plan.totalBlocks,
          totalBatches: plan.batches.length,
          completedBatches: 0,
          translatedBlocks: plan.translatedCount,
          failedBatches: 0,
          batches: {
            create: plan.batches.map((b) => ({
              batchIndex: b.batchIndex,
              status: 'PENDING',
              blockIds: b.blockIds,
              sourceHash: b.sourceHash,
            })),
          },
        })),
      },
    },
    include: {
      tasks: { orderBy: { chapterIndex: 'asc' } },
    },
  });

  return {
    notFound: false as const,
    created: true,
    resumed: false,
    job,
  };
}
