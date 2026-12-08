import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/auth';

/**
 * POST /api/books/check-duplicate
 * Checks if a novel with the given contentHash has already been uploaded:
 * 1. By the current user (triggers duplicate warning modal before finalizing upload)
 * 2. Globally across any user/admin (allows reusing master chunks with 0 new chunk rows)
 */
export async function POST(request: Request) {
  try {
    const user = await getCurrentUser(request);
    const body = await request.json().catch(() => ({}));
    const { contentHash, title } = body;

    if (!contentHash || typeof contentHash !== 'string') {
      return NextResponse.json({
        isDuplicateForUser: false,
        hasGlobalContent: false,
        contentSourceId: null,
      });
    }

    // 1. Check global ContentSource (only reuse if all expected ContentChunks exist)
    const existingSource = await prisma.contentSource.findUnique({
      where: { contentHash },
      select: {
        id: true,
        totalBlocks: true,
        title: true,
        _count: { select: { chunks: true } },
      },
    });

    let hasCompleteGlobalContent = false;
    if (existingSource) {
      const expectedChunks = Math.ceil(existingSource.totalBlocks / 50);
      const actualChunks = existingSource._count?.chunks;
      hasCompleteGlobalContent =
        typeof actualChunks === 'number'
          ? expectedChunks > 0 && actualChunks >= expectedChunks
          : true;
    }

    let isDuplicateForUser = false;
    let existingTitle: string | null = null;
    let existingBookId: string | null = null;

    // 2. If user is logged in, check if user already has this book
    if (user) {
      const userBook = await prisma.book.findFirst({
        where: {
          userId: user.id,
          contentHash,
          parentId: null,
        },
        select: { id: true, title: true, totalChapters: true },
      });

      if (userBook) {
        isDuplicateForUser = true;
        existingTitle = userBook.title;
        existingBookId = userBook.id;
      }
    }

    return NextResponse.json({
      isDuplicateForUser,
      existingTitle,
      existingBookId,
      hasGlobalContent: hasCompleteGlobalContent,
      contentSourceId: hasCompleteGlobalContent ? existingSource?.id || null : null,
      totalBlocks: hasCompleteGlobalContent ? existingSource?.totalBlocks || null : null,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
