import { NextResponse, after } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/auth';
import { isOwner } from '@/lib/owner';
import { isNextControlFlowError } from '@/lib/nextError';
import {
  getChapterTranslationSnapshot,
  resolveNovelChapters,
} from '@/lib/translation/chapterBlocks';
import { createOrResumeNovelJob } from '@/lib/translation/jobService';
import { runWorkerTick } from '@/lib/translation/worker';
import {
  SARVAM_OUTPUT_SCRIPT,
  SARVAM_TARGET_LANGUAGE,
  TRANSLATION_PROMPT_VERSION,
} from '@/lib/translation/constants';

interface RouteContext {
  params: Promise<{ bookId: string }>;
}

/**
 * GET /api/books/[bookId]/translation/novel
 * Returns per-chapter translation availability for authorized readers,
 * and full job orchestration progress for the owner only.
 */
export async function GET(request: Request, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { bookId } = await context.params;
    const book = await prisma.book.findFirst({
      where: {
        id: bookId,
        OR: [{ userId: user.id }, { isPublic: true }],
      },
    });

    if (!book) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    const resolved = await resolveNovelChapters(bookId);
    if (!resolved) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    const { rootBook, chapters } = resolved;
    const owner = isOwner(user);

    const chapterSummaries = await Promise.all(
      chapters.map(async (ch, idx) => {
        const snap = await getChapterTranslationSnapshot(ch.id);
        return {
          chapterId: ch.id,
          chapterIndex: ch.chapterIndex ?? idx,
          chapterTitle: ch.chapterTitle || ch.title,
          status: snap?.status ?? 'NOT_TRANSLATED',
          isComplete: snap?.isComplete ?? false,
          totalBlocks: snap?.totalBlocks ?? ch.blockCount,
          translatedCount: snap?.translatedCount ?? 0,
        };
      })
    );

    if (!owner) {
      return NextResponse.json({
        rootBookId: rootBook.id,
        title: rootBook.title,
        chapters: chapterSummaries,
      });
    }

    const job = await prisma.novelTranslationJob.findFirst({
      where: {
        bookId: rootBook.id,
        language: SARVAM_TARGET_LANGUAGE,
        script: SARVAM_OUTPUT_SCRIPT,
        promptVersion: TRANSLATION_PROMPT_VERSION,
      },
      orderBy: { createdAt: 'desc' },
      include: {
        tasks: {
          orderBy: { chapterIndex: 'asc' },
          include: {
            batches: {
              orderBy: { batchIndex: 'asc' },
              select: {
                id: true,
                batchIndex: true,
                status: true,
                attempts: true,
                lastError: true,
              },
            },
          },
        },
      },
    });

    const totalBlocks = chapterSummaries.reduce((s, c) => s + c.totalBlocks, 0);
    const translatedBlocks = chapterSummaries.reduce((s, c) => s + c.translatedCount, 0);

    return NextResponse.json({
      rootBookId: rootBook.id,
      title: rootBook.title,
      totalChapters: chapters.length,
      totalBlocks,
      translatedBlocks,
      chapters: chapterSummaries,
      job,
    });
  } catch (err: unknown) {
    if (isNextControlFlowError(err)) throw err;
    const msg = err instanceof Error ? err.message : 'Failed to load novel translation status.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

/**
 * POST /api/books/[bookId]/translation/novel
 * Strictly owner-only. Starts, resumes, pauses, retries, or regenerates a full-novel job.
 */
export async function POST(request: Request, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!isOwner(user)) {
      return NextResponse.json(
        { error: 'Forbidden: Only the application owner can manage novel translation jobs.' },
        { status: 403 }
      );
    }

    const { bookId } = await context.params;
    const book = await prisma.book.findFirst({
      where: {
        id: bookId,
        OR: [{ userId: user.id }, { isPublic: true }],
      },
    });

    if (!book) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    const body = await request.json().catch(() => ({}));
    const action = typeof body?.action === 'string' ? body.action : 'start';
    const rootBookId = book.parentId || book.id;

    if (action === 'pause') {
      const updated = await prisma.novelTranslationJob.updateMany({
        where: {
          bookId: rootBookId,
          status: { in: ['QUEUED', 'PROCESSING'] },
        },
        data: {
          status: 'PAUSED',
          lockedBy: null,
          leaseExpiresAt: null,
        },
      });
      return NextResponse.json({ success: true, pausedCount: updated.count });
    }

    if (action === 'retry_chapter' && typeof body?.chapterId === 'string') {
      const latestJob = await prisma.novelTranslationJob.findFirst({
        where: { bookId: rootBookId },
        orderBy: { createdAt: 'desc' },
      });

      if (!latestJob) {
        return NextResponse.json({ error: 'No translation job found for this book.' }, { status: 404 });
      }

      const task = await prisma.chapterTranslationTask.findFirst({
        where: { jobId: latestJob.id, chapterId: body.chapterId },
      });

      if (!task) {
        return NextResponse.json({ error: 'Chapter task not found.' }, { status: 404 });
      }

      await prisma.$transaction([
        prisma.translationBatch.updateMany({
          where: { taskId: task.id, status: { in: ['FAILED', 'PROCESSING'] } },
          data: { status: 'PENDING', lockedBy: null, leaseExpiresAt: null, lastError: null },
        }),
        prisma.chapterTranslationTask.update({
          where: { id: task.id },
          data: {
            status: 'PENDING',
            failedBatches: 0,
            lockedBy: null,
            leaseExpiresAt: null,
            lastError: null,
          },
        }),
        prisma.novelTranslationJob.update({
          where: { id: latestJob.id },
          data: {
            status: 'QUEUED',
            failedChapters: 0,
            lockedBy: null,
            leaseExpiresAt: null,
            completedAt: null,
          },
        }),
      ]);

      after(async () => {
        await runWorkerTick({ jobId: latestJob.id, maxBatches: 5, timeBudgetMs: 20_000 });
      });

      return NextResponse.json({ success: true, jobId: latestJob.id });
    }

    const result = await createOrResumeNovelJob(rootBookId, {
      regenerate: action === 'regenerate',
    });

    if (result.notFound) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    if (result.job.status === 'QUEUED' || result.job.status === 'PROCESSING') {
      after(async () => {
        await runWorkerTick({ jobId: result.job.id, maxBatches: 5, timeBudgetMs: 20_000 });
      });
    }

    return NextResponse.json({
      success: true,
      created: result.created,
      resumed: result.resumed,
      job: result.job,
    });
  } catch (err: unknown) {
    if (isNextControlFlowError(err)) throw err;
    const msg = err instanceof Error ? err.message : 'Failed to start novel translation job.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
