import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/auth';
import { Prisma } from '@prisma/client';
import { isNextControlFlowError } from '@/lib/nextError';

interface RouteContext {
  params: Promise<{ bookId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    const { bookId } = await context.params;

    const book = await prisma.book.findFirst({
      where: user
        ? {
            id: bookId,
            OR: [{ userId: user.id }, { isPublic: true }],
          }
        : {
            id: bookId,
            isPublic: true,
          },
      include: {
        contentSource: true,
      },
    });

    if (!book) {
      if (!user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    if (book.contentSourceId) {
      const CHUNK_SIZE = 50;
      const startBlock = book.startBlockIndex ?? 0;
      const totalAvailable = book.contentSource?.totalBlocks ?? (startBlock + book.blockCount);
      const endBlock = book.endBlockIndex ?? totalAvailable;
      const totalChapterBlocks = Math.max(0, endBlock - startBlock);
      const chunkCount = Math.ceil(totalChapterBlocks / CHUNK_SIZE);

      if (chunkCount === 0) {
        return NextResponse.json({ chunks: [] });
      }

      const masterStartIdx = Math.floor(startBlock / CHUNK_SIZE);
      const masterEndIdx = Math.floor((endBlock - 1) / CHUNK_SIZE);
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
          return NextResponse.json({ chunks: [], error: 'Incomplete content chunks' }, { status: 404 });
        }
        gatheredBlocks.push(...blocks);
      }

      const firstMasterBlockAbs = masterStartIdx * CHUNK_SIZE;
      const sliceFrom = startBlock - firstMasterBlockAbs;
      const sliceTo = sliceFrom + totalChapterBlocks;
      const allChapterBlocks = gatheredBlocks.slice(sliceFrom, sliceTo);

      const assembledChunks = [];
      for (let cIdx = 0; cIdx < chunkCount; cIdx++) {
        const cStart = cIdx * CHUNK_SIZE;
        const cEnd = Math.min(totalChapterBlocks, cStart + CHUNK_SIZE);
        const chunkBlocks = allChapterBlocks.slice(cStart, cEnd).map((b: any, i: number) => ({
          ...b,
          id: cStart + i,
        }));

        assembledChunks.push({
          id: `${bookId}:${cIdx}`,
          bookId,
          index: cIdx,
          blocks: chunkBlocks,
        });
      }

      return NextResponse.json({ chunks: assembledChunks });
    }

    const chunks = await prisma.chunk.findMany({
      where: { bookId },
      orderBy: { index: 'asc' },
    });

    return NextResponse.json({
      chunks: chunks.map((c) => ({
        id: c.id,
        bookId: c.bookId,
        index: c.index,
        blocks: c.blocks,
      })),
    });
  } catch (err: unknown) {
    if (isNextControlFlowError(err)) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { bookId } = await context.params;
    const body = await request.json();
    const { chunks } = body;

    if (!Array.isArray(chunks) || chunks.length === 0) {
      return NextResponse.json({ error: 'No chunks provided' }, { status: 400 });
    }

    const book = await prisma.book.findFirst({
      where: { id: bookId, userId: user.id },
    });

    if (!book) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    if (book.contentSourceId) {
      await prisma.contentChunk.createMany({
        data: chunks.map((c: { id: string; index: number; blocks: unknown }) => ({
          id: `${book.contentSourceId}:${c.index}`,
          contentSourceId: book.contentSourceId as string,
          index: c.index,
          blocks: c.blocks as Prisma.InputJsonValue,
        })),
        skipDuplicates: true,
      });
    } else {
      await prisma.chunk.createMany({
        data: chunks.map((c: { id: string; index: number; blocks: unknown }) => ({
          id: c.id,
          bookId,
          index: c.index,
          blocks: c.blocks as Prisma.InputJsonValue,
        })),
        skipDuplicates: true,
      });
    }

    return NextResponse.json({ success: true, count: chunks.length });
  } catch (err: unknown) {
    if (isNextControlFlowError(err)) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
