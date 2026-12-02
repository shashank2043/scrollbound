import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/auth';
import { isAdmin } from '@/lib/admin';
import { Prisma } from '@prisma/client';
import { isNextControlFlowError } from '@/lib/nextError';

interface BatchChapterPayload {
  id: string;
  title: string;
  blockCount?: number;
  chunkCount?: number;
  parentId?: string | null;
  chapterIndex?: number | null;
  chapterTitle?: string | null;
  totalChapters?: number | null;
  nextBookId?: string | null;
  prevBookId?: string | null;
  isPublic?: boolean;
  contentSourceId?: string | null;
  startBlockIndex?: number | null;
  endBlockIndex?: number | null;
  contentHash?: string | null;
  chunks?: Array<{ id: string; index: number; blocks: unknown }>;
}

/**
 * POST /api/books/batch
 * Bulk-creates child chapter Book records in a single database query,
 * avoiding dozens of sequential HTTP requests and Supavisor pool contention.
 */
export async function POST(request: Request) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized. Please log in.' }, { status: 401 });
    }

    const body = await request.json();
    const chapters: BatchChapterPayload[] = Array.isArray(body.chapters) ? body.chapters : [];

    if (chapters.length === 0) {
      return NextResponse.json({ error: 'No chapters provided.' }, { status: 400 });
    }

    const hasPublic = chapters.some((c) => Boolean(c.isPublic));
    if (hasPublic && !isAdmin(user.email)) {
      return NextResponse.json(
        { error: 'Forbidden: Only the admin can upload books to the public library.' },
        { status: 403 }
      );
    }

    const bookRows = chapters.map((c) => ({
      id: c.id,
      userId: user.id,
      title: (c.title || 'Untitled Chapter').trim(),
      blockCount: c.blockCount || 0,
      chunkCount: c.chunkCount || 0,
      parentId: c.parentId || null,
      chapterIndex: typeof c.chapterIndex === 'number' ? c.chapterIndex : null,
      chapterTitle: c.chapterTitle ? c.chapterTitle.trim() : null,
      totalChapters: typeof c.totalChapters === 'number' ? c.totalChapters : null,
      nextBookId: c.nextBookId || null,
      prevBookId: c.prevBookId || null,
      isPublic: Boolean(c.isPublic),
      contentSourceId: c.contentSourceId || null,
      startBlockIndex: typeof c.startBlockIndex === 'number' ? c.startBlockIndex : null,
      endBlockIndex: typeof c.endBlockIndex === 'number' ? c.endBlockIndex : null,
      contentHash: c.contentHash || null,
    }));

    await prisma.book.createMany({
      data: bookRows,
      skipDuplicates: true,
    });

    // If any chapters do not use a ContentSource, insert their legacy chunks in batches
    const legacyChunks: Array<{
      id: string;
      bookId: string;
      index: number;
      blocks: Prisma.InputJsonValue;
    }> = [];

    for (const c of chapters) {
      if (!c.contentSourceId && Array.isArray(c.chunks) && c.chunks.length > 0) {
        for (const ch of c.chunks) {
          legacyChunks.push({
            id: ch.id,
            bookId: c.id,
            index: ch.index,
            blocks: ch.blocks as Prisma.InputJsonValue,
          });
        }
      }
    }

    if (legacyChunks.length > 0) {
      const CHUNK_INSERT_BATCH = 50;
      for (let i = 0; i < legacyChunks.length; i += CHUNK_INSERT_BATCH) {
        await prisma.chunk.createMany({
          data: legacyChunks.slice(i, i + CHUNK_INSERT_BATCH),
          skipDuplicates: true,
        });
      }
    }

    return NextResponse.json({
      success: true,
      count: bookRows.length,
    });
  } catch (err: unknown) {
    if (isNextControlFlowError(err)) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
