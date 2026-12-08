import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/auth';
import { isNextControlFlowError } from '@/lib/nextError';

interface RouteContext {
  params: Promise<{ bookId: string; index: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    const { bookId, index: indexStr } = await context.params;
    const index = parseInt(indexStr, 10);

    if (!Number.isFinite(index) || index < 0) {
      return NextResponse.json({ error: 'Invalid chunk index' }, { status: 400 });
    }

    const book = await prisma.book.findFirst({
      where: {
        id: bookId,
        ...(user
          ? {
              OR: [{ userId: user.id }, { isPublic: true }],
            }
          : {
              isPublic: true,
            }),
      },
      include: {
        contentSource: true,
      },
    });

    if (!book) {
      if (!user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      return NextResponse.json({ chunk: null }, { status: 404 });
    }

    // Deduplication Engine: If book points to a ContentSource, slice dynamic chunk
    if (book.contentSourceId) {
      const CHUNK_SIZE = 50;
      const startBlock = book.startBlockIndex ?? 0;
      const totalAvailable = book.contentSource?.totalBlocks ?? (startBlock + book.blockCount);
      const endBlock = book.endBlockIndex ?? totalAvailable;
      const totalChapterBlocks = Math.max(0, endBlock - startBlock);

      const relStart = index * CHUNK_SIZE;
      if (relStart >= totalChapterBlocks) {
        return NextResponse.json({ chunk: null }, { status: 404 });
      }

      const relEnd = Math.min(totalChapterBlocks, relStart + CHUNK_SIZE);
      const absStart = startBlock + relStart;
      const absEnd = startBlock + relEnd;

      const masterStartIdx = Math.floor(absStart / CHUNK_SIZE);
      const masterEndIdx = Math.floor((absEnd - 1) / CHUNK_SIZE);

      const neededIndices: number[] = [];
      for (let i = masterStartIdx; i <= masterEndIdx; i++) {
        neededIndices.push(i);
      }

      const masterChunks = await prisma.contentChunk.findMany({
        where: {
          contentSourceId: book.contentSourceId,
          index: { in: neededIndices },
        },
        orderBy: { index: 'asc' },
      });

      const masterChunkMap = new Map<number, unknown[]>();
      for (const mc of masterChunks) {
        if (Array.isArray(mc.blocks)) {
          masterChunkMap.set(mc.index, mc.blocks);
        }
      }

      const gatheredBlocks: unknown[] = [];
      for (const neededIdx of neededIndices) {
        const blocks = masterChunkMap.get(neededIdx);
        if (!blocks) {
          return NextResponse.json({ chunk: null }, { status: 404 });
        }
        gatheredBlocks.push(...blocks);
      }

      const firstMasterBlockAbs = masterStartIdx * CHUNK_SIZE;
      const sliceFrom = absStart - firstMasterBlockAbs;
      const sliceTo = sliceFrom + (absEnd - absStart);
      const rawSliced = gatheredBlocks.slice(sliceFrom, sliceTo);

      if (rawSliced.length === 0) {
        return NextResponse.json({ chunk: null }, { status: 404 });
      }

      // Re-normalize IDs starting from 0 (or relative to chapter block)
      const normalizedBlocks = rawSliced.map((b, i: number) => ({
        ...(b as Record<string, unknown>),
        id: relStart + i,
      }));

      return NextResponse.json({
        chunk: {
          id: `${bookId}:${index}`,
          bookId,
          index,
          blocks: normalizedBlocks,
        },
      });
    }

    // Fallback: Legacy books without ContentSource
    const chunk = await prisma.chunk.findFirst({
      where: {
        bookId,
        index,
      },
    });

    if (!chunk) {
      return NextResponse.json({ chunk: null }, { status: 404 });
    }

    return NextResponse.json({
      chunk: {
        id: chunk.id,
        bookId: chunk.bookId,
        index: chunk.index,
        blocks: chunk.blocks,
      },
    });
  } catch (err: unknown) {
    if (isNextControlFlowError(err)) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
