import crypto from 'crypto';
import { prisma } from '../prisma';
import {
  LEASE_DURATION_MS,
  MAX_BATCH_ATTEMPTS,
  SARVAM_MODEL,
  SARVAM_OUTPUT_SCRIPT,
  SARVAM_PROVIDER,
  SARVAM_TARGET_LANGUAGE,
  TRANSLATION_PROMPT_VERSION,
} from './constants';
import { hashBlockSource, translateBlockBatch } from './batcher';
import { loadBookBlocks } from './chapterBlocks';
import { sanitizeTranslationError } from './jobService';
import { SarvamApiError, SarvamTranslateFn, translateWithSarvam } from './sarvamClient';

export interface WorkerTickResult {
  processedBatches: number;
  succeededBatches: number;
  failedBatches: number;
  jobId: string | null;
  done: boolean;
}

/**
 * Reclaims expired processing leases on jobs, chapter tasks, and batches
 * so interrupted workers (crash, timeout, restart) recover cleanly.
 */
export async function reclaimExpiredLeases(now: Date = new Date()) {
  await prisma.$transaction([
    prisma.translationBatch.updateMany({
      where: {
        status: 'PROCESSING',
        leaseExpiresAt: { lt: now },
      },
      data: {
        status: 'PENDING',
        lockedBy: null,
        leaseExpiresAt: null,
      },
    }),
    prisma.chapterTranslationTask.updateMany({
      where: {
        status: 'PROCESSING',
        leaseExpiresAt: { lt: now },
      },
      data: {
        status: 'PENDING',
        lockedBy: null,
        leaseExpiresAt: null,
      },
    }),
    prisma.novelTranslationJob.updateMany({
      where: {
        status: 'PROCESSING',
        leaseExpiresAt: { lt: now },
      },
      data: {
        status: 'QUEUED',
        lockedBy: null,
        leaseExpiresAt: null,
      },
    }),
  ]);
}

/**
 * Recomputes and persists ChapterTranslationTask and NovelTranslationJob progress
 * from actual database state so progress is always accurate and crash-safe.
 */
async function syncTaskAndJobProgress(taskId: string, jobId: string | null) {
  const task = await prisma.chapterTranslationTask.findUnique({
    where: { id: taskId },
    include: { batches: true },
  });
  if (!task) return;

  const completedBatches = task.batches.filter((b) => b.status === 'COMPLETED').length;
  const failedBatches = task.batches.filter((b) => b.status === 'FAILED').length;
  const pendingOrProcessing = task.batches.filter(
    (b) => b.status === 'PENDING' || b.status === 'PROCESSING'
  ).length;

  const translatedBlocks = await prisma.blockTranslation.count({
    where: {
      bookId: task.chapterId,
      language: task.language,
      script: task.script,
      promptVersion: task.promptVersion,
    },
  });

  let taskStatus = task.status;
  if (pendingOrProcessing === 0) {
    if (failedBatches === 0) {
      taskStatus = 'COMPLETED';
    } else if (completedBatches > 0 || translatedBlocks > 0) {
      taskStatus = 'PARTIALLY_TRANSLATED';
    } else {
      taskStatus = 'FAILED';
    }
  } else {
    taskStatus = 'PROCESSING';
  }

  await prisma.chapterTranslationTask.update({
    where: { id: task.id },
    data: {
      status: taskStatus,
      completedBatches,
      failedBatches,
      translatedBlocks,
      lockedBy: pendingOrProcessing === 0 ? null : task.lockedBy,
      leaseExpiresAt: pendingOrProcessing === 0 ? null : task.leaseExpiresAt,
    },
  });

  if (!jobId) return;

  const job = await prisma.novelTranslationJob.findUnique({
    where: { id: jobId },
    include: { tasks: true },
  });
  if (!job || job.status === 'PAUSED') return;

  const completedChapters = job.tasks.filter((t) => t.status === 'COMPLETED').length;
  const failedChapters = job.tasks.filter(
    (t) => t.status === 'FAILED' || t.status === 'PARTIALLY_TRANSLATED'
  ).length;
  const remainingTasks = job.tasks.filter(
    (t) => t.status === 'PENDING' || t.status === 'PROCESSING'
  ).length;
  const totalTranslatedBlocks = job.tasks.reduce((sum, t) => sum + t.translatedBlocks, 0);

  let jobStatus = job.status;
  let completedAt: Date | null = null;
  if (remainingTasks === 0) {
    completedAt = new Date();
    if (failedChapters === 0) {
      jobStatus = 'COMPLETED';
    } else if (completedChapters > 0 || totalTranslatedBlocks > 0) {
      jobStatus = 'PARTIALLY_COMPLETED';
    } else {
      jobStatus = 'FAILED';
    }
  } else {
    jobStatus = 'PROCESSING';
  }

  await prisma.novelTranslationJob.update({
    where: { id: job.id },
    data: {
      status: jobStatus,
      completedChapters,
      failedChapters,
      translatedBlocks: totalTranslatedBlocks,
      completedAt,
      ...(remainingTasks === 0 ? { lockedBy: null, leaseExpiresAt: null } : {}),
    },
  });
}

/**
 * Processes pending batches for active NovelTranslationJobs sequentially by chapter & batch.
 * Safe against concurrent workers via atomic lease-claiming (`updateMany`).
 */
export async function runWorkerTick(options?: {
  workerId?: string;
  maxBatches?: number;
  timeBudgetMs?: number;
  jobId?: string;
  translateFn?: SarvamTranslateFn;
}): Promise<WorkerTickResult> {
  const workerId = options?.workerId ?? `worker-${crypto.randomUUID()}`;
  const maxBatches = options?.maxBatches ?? 10;
  const timeBudgetMs = options?.timeBudgetMs ?? 20_000;
  const translateFn = options?.translateFn ?? translateWithSarvam;
  const startMs = Date.now();

  await reclaimExpiredLeases();

  let processedBatches = 0;
  let succeededBatches = 0;
  let failedBatches = 0;
  let activeJobId: string | null = options?.jobId ?? null;

  while (processedBatches < maxBatches && Date.now() - startMs < timeBudgetMs) {
    // 1. Find a QUEUED or PROCESSING job (or the specified jobId)
    const job = await prisma.novelTranslationJob.findFirst({
      where: {
        ...(activeJobId ? { id: activeJobId } : {}),
        status: { in: ['QUEUED', 'PROCESSING'] },
      },
      orderBy: { createdAt: 'asc' },
    });

    if (!job) {
      return {
        processedBatches,
        succeededBatches,
        failedBatches,
        jobId: activeJobId,
        done: true,
      };
    }

    activeJobId = job.id;

    // Mark job PROCESSING with lease
    if (job.status === 'QUEUED') {
      await prisma.novelTranslationJob.updateMany({
        where: { id: job.id, status: 'QUEUED' },
        data: {
          status: 'PROCESSING',
          startedAt: job.startedAt ?? new Date(),
          lockedBy: workerId,
          leaseExpiresAt: new Date(Date.now() + LEASE_DURATION_MS),
        },
      });
    }

    // 2. Pick the first incomplete chapter task ordered by chapterIndex ASC
    const task = await prisma.chapterTranslationTask.findFirst({
      where: {
        jobId: job.id,
        status: { in: ['PENDING', 'PROCESSING'] },
      },
      orderBy: { chapterIndex: 'asc' },
    });

    if (!task) {
      // Finalize job if all tasks are done
      const anyTask = await prisma.chapterTranslationTask.findFirst({
        where: { jobId: job.id },
      });
      if (anyTask) {
        await syncTaskAndJobProgress(anyTask.id, job.id);
      }
      return {
        processedBatches,
        succeededBatches,
        failedBatches,
        jobId: job.id,
        done: true,
      };
    }

    // 3. Find next PENDING batch in this chapter
    const candidateBatch = await prisma.translationBatch.findFirst({
      where: {
        taskId: task.id,
        status: 'PENDING',
      },
      orderBy: { batchIndex: 'asc' },
    });

    if (!candidateBatch) {
      await syncTaskAndJobProgress(task.id, job.id);
      continue;
    }

    // 4. Atomically claim the batch so two workers cannot process it simultaneously
    const leaseExpiresAt = new Date(Date.now() + LEASE_DURATION_MS);
    const claim = await prisma.translationBatch.updateMany({
      where: {
        id: candidateBatch.id,
        status: 'PENDING',
      },
      data: {
        status: 'PROCESSING',
        lockedBy: workerId,
        leaseExpiresAt,
        attempts: { increment: 1 },
      },
    });

    if (claim.count === 0) {
      // Another worker claimed this batch concurrently
      continue;
    }

    // Refresh task & job leases
    await prisma.chapterTranslationTask.update({
      where: { id: task.id },
      data: { status: 'PROCESSING', lockedBy: workerId, leaseExpiresAt },
    });
    await prisma.novelTranslationJob.update({
      where: { id: job.id },
      data: { lockedBy: workerId, leaseExpiresAt },
    });

    processedBatches++;

    try {
      const loaded = await loadBookBlocks(task.chapterId);
      const blockIds = Array.isArray(candidateBatch.blockIds)
        ? (candidateBatch.blockIds as number[])
        : [];
      const blockMap = new Map((loaded?.blocks ?? []).map((b) => [b.id, b]));
      const targetBlocks = blockIds
        .map((id) => blockMap.get(id))
        .filter((b): b is NonNullable<typeof b> => Boolean(b));

      // Recheck BlockTranslation cache before calling Sarvam API
      const existingCached = await prisma.blockTranslation.findMany({
        where: {
          bookId: task.chapterId,
          blockId: { in: blockIds },
          language: SARVAM_TARGET_LANGUAGE,
          script: SARVAM_OUTPUT_SCRIPT,
          promptVersion: TRANSLATION_PROMPT_VERSION,
        },
      });
      const cachedById = new Map(existingCached.map((c) => [c.blockId, c]));

      const uncachedBlocks = targetBlocks.filter((b) => {
        const cached = cachedById.get(b.id);
        return !cached || cached.sourceHash !== hashBlockSource(b);
      });

      if (uncachedBlocks.length > 0) {
        const translatedMap = await translateBlockBatch(uncachedBlocks, translateFn);

        // Immediately commit successful batch to PostgreSQL
        await prisma.$transaction(
          uncachedBlocks.map((block) => {
            const translatedText = translatedMap.get(block.id) ?? '';
            const sourceHash = hashBlockSource(block);
            return prisma.blockTranslation.upsert({
              where: {
                bookId_blockId_language_script_promptVersion: {
                  bookId: task.chapterId,
                  blockId: block.id,
                  language: SARVAM_TARGET_LANGUAGE,
                  script: SARVAM_OUTPUT_SCRIPT,
                  promptVersion: TRANSLATION_PROMPT_VERSION,
                },
              },
              create: {
                bookId: task.chapterId,
                chapterId: task.chapterId,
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
      }

      await prisma.translationBatch.update({
        where: { id: candidateBatch.id },
        data: {
          status: 'COMPLETED',
          completedAt: new Date(),
          lockedBy: null,
          leaseExpiresAt: null,
          lastError: null,
        },
      });

      succeededBatches++;
    } catch (err: unknown) {
      failedBatches++;
      const errorMsg = sanitizeTranslationError(err);
      const isRetryable = err instanceof SarvamApiError ? err.retryable : false;
      const newAttempts = candidateBatch.attempts + 1;
      const shouldFailPermanently = !isRetryable || newAttempts >= MAX_BATCH_ATTEMPTS;

      await prisma.translationBatch.update({
        where: { id: candidateBatch.id },
        data: {
          status: shouldFailPermanently ? 'FAILED' : 'PENDING',
          lastError: errorMsg,
          lockedBy: null,
          leaseExpiresAt: null,
        },
      });

      await prisma.novelTranslationJob.update({
        where: { id: job.id },
        data: { lastError: errorMsg },
      });
    }

    await syncTaskAndJobProgress(task.id, job.id);
  }

  return {
    processedBatches,
    succeededBatches,
    failedBatches,
    jobId: activeJobId,
    done: false,
  };
}
