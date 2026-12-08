import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/auth';
import { isAdmin } from '@/lib/admin';
import { Prisma } from '@prisma/client';
import { isNextControlFlowError } from '@/lib/nextError';

export async function GET(request?: Request) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ books: [], progressMap: {} }, { status: 200 });
    }

    const books = await prisma.book.findMany({
      where: { userId: user.id },
      include: {
        progress: {
          where: { userId: user.id },
        },
      },
      orderBy: [
        { lastReadAt: 'desc' },
        { updatedAt: 'desc' },
      ],
    });

    const progressMap: Record<string, {
      bookId: string;
      blockId: number;
      offset: number;
      percent: number;
      updatedAt: number;
    }> = {};

    const formattedBooks = books.map((b) => {
      if (b.progress.length > 0) {
        const p = b.progress[0];
        progressMap[b.id] = {
          bookId: p.bookId,
          blockId: p.blockId,
          offset: p.offset,
          percent: p.percent,
          updatedAt: p.updatedAt.getTime(),
        };
      }

      return {
        id: b.id,
        title: b.title,
        createdAt: b.createdAt.getTime(),
        updatedAt: b.updatedAt.getTime(),
        lastReadAt: b.lastReadAt ? b.lastReadAt.getTime() : undefined,
        blockCount: b.blockCount,
        chunkCount: b.chunkCount,
        parentId: b.parentId,
        chapterIndex: b.chapterIndex,
        chapterTitle: b.chapterTitle,
        totalChapters: b.totalChapters,
        nextBookId: b.nextBookId,
        prevBookId: b.prevBookId,
        isPublic: b.isPublic,
      };
    });

    return NextResponse.json(
      { books: formattedBooks, progressMap },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
    );
  } catch (err: unknown) {
    if (isNextControlFlowError(err)) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized. Please log in.' }, { status: 401 });
    }

    const body = await request.json();
    const {
      id,
      title,
      blockCount,
      chunkCount,
      chunks,
      parentId,
      chapterIndex,
      chapterTitle,
      totalChapters,
      nextBookId,
      prevBookId,
      isPublic,
      contentSourceId,
      startBlockIndex,
      endBlockIndex,
      contentHash,
    } = body;

    // Only designated admin (shashankpulluri1@gmail.com) can publish to Public Library
    if (isPublic && !isAdmin(user.email)) {
      return NextResponse.json(
        { error: 'Forbidden: Only the admin (shashankpulluri1@gmail.com) can upload books to the public library.' },
        { status: 403 }
      );
    }

    if (!id || !title || !Array.isArray(chunks)) {
      return NextResponse.json({ error: 'Invalid book payload.' }, { status: 400 });
    }

    // Save in transaction: Book + Chunks or ContentSource deduplication
    const book = await prisma.$transaction(async (tx) => {
      let resolvedSourceId = contentSourceId || null;

      // Deduplication check: if contentHash is provided but no contentSourceId, check DB
      if (!resolvedSourceId && contentHash) {
        const existingSource = await tx.contentSource.findUnique({
          where: { contentHash },
        });

        if (existingSource) {
          resolvedSourceId = existingSource.id;
          if (chunks.length > 0) {
            await tx.contentChunk.createMany({
              data: chunks.map((c: { id: string; index: number; blocks: unknown }) => ({
                id: `${existingSource.id}:${c.index}`,
                contentSourceId: existingSource.id,
                index: c.index,
                blocks: c.blocks as Prisma.InputJsonValue,
              })),
              skipDuplicates: true,
            });
          }
        } else if (chunks.length > 0) {
          // First time this novel has ever been uploaded: create Master ContentSource & ContentChunks
          const newSource = await tx.contentSource.create({
            data: {
              contentHash,
              title: title.trim(),
              totalBlocks: blockCount || 0,
            },
          });
          resolvedSourceId = newSource.id;

          await tx.contentChunk.createMany({
            data: chunks.map((c: { id: string; index: number; blocks: unknown }) => ({
              id: `${newSource.id}:${c.index}`,
              contentSourceId: newSource.id,
              index: c.index,
              blocks: c.blocks as Prisma.InputJsonValue,
            })),
          });
        }
      }

      const createdBook = await tx.book.create({
        data: {
          id,
          userId: user.id,
          title: title.trim(),
          blockCount: blockCount || 0,
          chunkCount: chunkCount || chunks.length,
          parentId: parentId || null,
          chapterIndex: typeof chapterIndex === 'number' ? chapterIndex : null,
          chapterTitle: chapterTitle ? chapterTitle.trim() : null,
          totalChapters: typeof totalChapters === 'number' ? totalChapters : null,
          nextBookId: nextBookId || null,
          prevBookId: prevBookId || null,
          isPublic: Boolean(isPublic),
          contentSourceId: resolvedSourceId,
          startBlockIndex: typeof startBlockIndex === 'number' ? startBlockIndex : null,
          endBlockIndex: typeof endBlockIndex === 'number' ? endBlockIndex : null,
          contentHash: contentHash || null,
        },
      });

      // Only insert into individual chunks table if NOT backed by a deduplicated ContentSource
      if (!resolvedSourceId && chunks.length > 0) {
        await tx.chunk.createMany({
          data: chunks.map((c: { id: string; index: number; blocks: unknown }) => ({
            id: c.id,
            bookId: id,
            index: c.index,
            blocks: c.blocks as Prisma.InputJsonValue,
          })),
        });
      }

      return createdBook;
    }, {
      maxWait: 15000,
      timeout: 30000,
    });

    return NextResponse.json({
      book: {
        id: book.id,
        title: book.title,
        createdAt: book.createdAt.getTime(),
        updatedAt: book.updatedAt.getTime(),
        blockCount: book.blockCount,
        chunkCount: book.chunkCount,
        parentId: book.parentId,
        chapterIndex: book.chapterIndex,
        chapterTitle: book.chapterTitle,
        totalChapters: book.totalChapters,
        nextBookId: book.nextBookId,
        prevBookId: book.prevBookId,
        isPublic: book.isPublic,
        contentSourceId: book.contentSourceId,
        startBlockIndex: book.startBlockIndex,
        endBlockIndex: book.endBlockIndex,
        contentHash: book.contentHash,
      },
      success: true,
    });
  } catch (err: unknown) {
    if (isNextControlFlowError(err)) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
