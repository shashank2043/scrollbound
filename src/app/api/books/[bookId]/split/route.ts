import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/auth';
import { Prisma } from '@prisma/client';

interface RouteContext {
  params: Promise<{ bookId: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { bookId } = await context.params;
    const body = await request.json();
    const { chapters } = body;

    if (!Array.isArray(chapters) || chapters.length === 0) {
      return NextResponse.json({ error: 'Invalid chapters data' }, { status: 400 });
    }

    const parentBook = await prisma.book.findFirst({
      where: { id: bookId, userId: user.id },
      include: {
        progress: {
          where: { userId: user.id },
        },
        bookmarks: {
          where: { userId: user.id },
        },
      },
    });

    if (!parentBook) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    // Retrieve any existing child bookmarks and previous chapters in case of re-splitting
    const existingChildChapters = await prisma.book.findMany({
      where: { parentId: bookId, userId: user.id },
      orderBy: { chapterIndex: 'asc' },
      include: {
        bookmarks: {
          where: { userId: user.id },
        },
      },
    });

    // Collect all bookmarks to migrate with their global block coordinates
    const allBookmarksToMigrate: {
      id: string;
      globalBlockId: number;
      snippet: string;
      note: string | null;
      createdAt: Date;
    }[] = [
      ...parentBook.bookmarks.map((b) => ({
        id: b.id,
        globalBlockId: b.blockId,
        snippet: b.snippet,
        note: b.note,
        createdAt: b.createdAt,
      })),
    ];

    for (const ch of existingChildChapters) {
      let globalOffset = 0;
      for (const prevCh of existingChildChapters) {
        if ((prevCh.chapterIndex ?? 0) < (ch.chapterIndex ?? 0)) {
          globalOffset += prevCh.blockCount;
        }
      }
      for (const cb of ch.bookmarks) {
        allBookmarksToMigrate.push({
          id: cb.id,
          globalBlockId: cb.blockId + globalOffset,
          snippet: cb.snippet,
          note: cb.note,
          createdAt: cb.createdAt,
        });
      }
    }

    const createdChapters = await prisma.$transaction(
      async (tx) => {
        // 1. Delete any previously generated chapters for this parent book
        await tx.book.deleteMany({
          where: { parentId: bookId, userId: user.id },
        });

        // 2. Update parent book's totalChapters
        await tx.book.update({
          where: { id: bookId },
          data: {
            totalChapters: chapters.length,
            updatedAt: new Date(),
          },
        });

        // 3. Batch insert all chapter books in a single round-trip query
        const hasParentSource = Boolean(parentBook.contentSourceId);
        const parentBaseOffset = parentBook.startBlockIndex ?? 0;

        let accumulatedOffset = 0;
        const chapterBooksData = chapters.map((ch: any) => {
          const chStart = typeof ch.startBlockIndex === 'number' ? ch.startBlockIndex : accumulatedOffset;
          const chEnd = typeof ch.endBlockIndex === 'number' ? ch.endBlockIndex : (chStart + (ch.blockCount || 0));
          accumulatedOffset = chEnd;

          return {
            id: ch.id,
            userId: user.id,
            title: ch.title,
            parentId: bookId,
            chapterIndex: ch.chapterIndex,
            chapterTitle: ch.chapterTitle,
            totalChapters: chapters.length,
            nextBookId: ch.nextBookId || null,
            prevBookId: ch.prevBookId || null,
            blockCount: ch.blockCount || 0,
            chunkCount: ch.chunkCount || (ch.chunks?.length ?? 0),
            isPublic: parentBook.isPublic,
            contentSourceId: parentBook.contentSourceId || null,
            contentHash: parentBook.contentHash || null,
            startBlockIndex: hasParentSource ? parentBaseOffset + chStart : null,
            endBlockIndex: hasParentSource ? parentBaseOffset + chEnd : null,
          };
        });

        await tx.book.createMany({
          data: chapterBooksData,
        });

        // 4. Batch insert chunks across chapters ONLY if not backed by ContentSource
        if (!hasParentSource) {
          const allChunksData = chapters.flatMap((ch) =>
            Array.isArray(ch.chunks)
              ? ch.chunks.map((c: { id: string; index: number; blocks: unknown }) => ({
                  id: c.id,
                  bookId: ch.id,
                  index: c.index,
                  blocks: c.blocks as Prisma.InputJsonValue,
                }))
              : []
          );

          if (allChunksData.length > 0) {
            await tx.chunk.createMany({
              data: allChunksData,
            });
          }
        }

        // 5. Migrate user's existing reading progress to the appropriate chapter if available
        if (parentBook.progress.length > 0) {
          const oldProg = parentBook.progress[0];
          let accumulatedBlocks = 0;
          let matchedChapter = chapterBooksData[0];
          let relativeBlockId = oldProg.blockId;

          for (const ch of chapterBooksData) {
            if (
              oldProg.blockId >= accumulatedBlocks &&
              oldProg.blockId < accumulatedBlocks + ch.blockCount
            ) {
              matchedChapter = ch;
              relativeBlockId = oldProg.blockId - accumulatedBlocks;
              break;
            }
            accumulatedBlocks += ch.blockCount;
          }

          if (matchedChapter) {
            const chapterPercent =
              matchedChapter.blockCount > 0
                ? Math.min(
                    100,
                    Math.round((relativeBlockId / matchedChapter.blockCount) * 100)
                  )
                : 0;

            await tx.progress.upsert({
              where: {
                userId_bookId: {
                  userId: user.id,
                  bookId: matchedChapter.id,
                },
              },
              update: {
                blockId: relativeBlockId,
                offset: oldProg.offset,
                percent: chapterPercent,
                updatedAt: new Date(),
              },
              create: {
                userId: user.id,
                bookId: matchedChapter.id,
                blockId: relativeBlockId,
                offset: oldProg.offset,
                percent: chapterPercent,
              },
            });
          }
        }

        // 6. Migrate user's existing bookmarks to the appropriate chapters
        for (const bm of allBookmarksToMigrate) {
          let accumulatedBlocks = 0;
          let matchedChapter = chapterBooksData[0];
          let relativeBlockId = bm.globalBlockId;

          for (const ch of chapterBooksData) {
            if (
              bm.globalBlockId >= accumulatedBlocks &&
              bm.globalBlockId < accumulatedBlocks + ch.blockCount
            ) {
              matchedChapter = ch;
              relativeBlockId = bm.globalBlockId - accumulatedBlocks;
              break;
            }
            accumulatedBlocks += ch.blockCount;
          }

          if (matchedChapter) {
            await tx.bookmark.upsert({
              where: { id: bm.id },
              update: {
                bookId: matchedChapter.id,
                blockId: relativeBlockId,
                snippet: bm.snippet,
                note: bm.note,
              },
              create: {
                id: bm.id,
                userId: user.id,
                bookId: matchedChapter.id,
                blockId: relativeBlockId,
                snippet: bm.snippet,
                note: bm.note,
                createdAt: bm.createdAt,
              },
            });
          }
        }

        return chapterBooksData;
      },
      {
        maxWait: 15000,
        timeout: 30000,
      }
    );

    return NextResponse.json({
      success: true,
      chaptersCount: createdChapters.length,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
