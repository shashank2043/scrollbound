import { prisma } from '../prisma';
import { Block } from '../types';
import {
  ChapterTranslationAvailability,
  SARVAM_OUTPUT_SCRIPT,
  SARVAM_TARGET_LANGUAGE,
  TRANSLATION_PROMPT_VERSION,
} from './constants';
import { hashBlockSource } from './batcher';

const CHUNK_SIZE = 50;

/**
 * Loads all ordered blocks (with normalized 0..N-1 IDs) for a chapter Book or standalone Book.
 * Mirrors the exact block slicing logic in `/api/books/[bookId]/chunks/[index]`.
 */
export async function loadBookBlocks(bookId: string): Promise<{
  book: {
    id: string;
    userId: string;
    title: string;
    parentId: string | null;
    chapterIndex: number | null;
    chapterTitle: string | null;
    totalChapters: number | null;
    blockCount: number;
    isPublic: boolean;
    contentSourceId: string | null;
    startBlockIndex: number | null;
    endBlockIndex: number | null;
  };
  blocks: Block[];
} | null> {
  const book = await prisma.book.findUnique({
    where: { id: bookId },
    include: { contentSource: true },
  });

  if (!book) return null;

  if (book.contentSourceId) {
    const startBlock = book.startBlockIndex ?? 0;
    const totalAvailable = book.contentSource?.totalBlocks ?? startBlock + book.blockCount;
    const endBlock = book.endBlockIndex ?? totalAvailable;
    const totalChapterBlocks = Math.max(0, endBlock - startBlock);

    if (totalChapterBlocks === 0) {
      return { book, blocks: [] };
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

    const gathered: Block[] = [];
    for (const mc of masterChunks) {
      if (Array.isArray(mc.blocks)) {
        gathered.push(...(mc.blocks as unknown as Block[]));
      }
    }

    const firstMasterAbs = masterStartIdx * CHUNK_SIZE;
    const sliceFrom = startBlock - firstMasterAbs;
    const sliceTo = sliceFrom + totalChapterBlocks;
    const sliced = gathered.slice(sliceFrom, sliceTo);

    const normalized: Block[] = sliced.map((b, idx) => ({
      id: idx,
      type: b.type === 'heading' ? 'heading' : 'paragraph',
      text: typeof b.text === 'string' ? b.text : '',
      ...(typeof b.pageNumber === 'number' ? { pageNumber: b.pageNumber } : {}),
    }));

    return { book, blocks: normalized };
  }

  // Legacy books stored in `chunks` table
  const chunks = await prisma.chunk.findMany({
    where: { bookId },
    orderBy: { index: 'asc' },
  });

  const blocks: Block[] = [];
  for (const ch of chunks) {
    if (Array.isArray(ch.blocks)) {
      for (const b of ch.blocks as unknown as Block[]) {
        blocks.push({
          id: typeof b.id === 'number' ? b.id : blocks.length,
          type: b.type === 'heading' ? 'heading' : 'paragraph',
          text: typeof b.text === 'string' ? b.text : '',
          ...(typeof b.pageNumber === 'number' ? { pageNumber: b.pageNumber } : {}),
        });
      }
    }
  }

  return { book, blocks };
}

/**
 * Resolves the root novel ID and ordered list of chapter Books for any bookId
 * (whether bookId is a parent novel, a child chapter, or an unsplit standalone book).
 */
export async function resolveNovelChapters(bookId: string) {
  const target = await prisma.book.findUnique({
    where: { id: bookId },
  });

  if (!target) return null;

  const rootId = target.parentId || target.id;
  const rootBook =
    target.parentId
      ? await prisma.book.findUnique({ where: { id: rootId } })
      : target;

  if (!rootBook) return null;

  const childChapters = await prisma.book.findMany({
    where: { parentId: rootId },
    orderBy: { chapterIndex: 'asc' },
  });

  const chapters = childChapters.length > 0 ? childChapters : [rootBook];
  return { rootBook, chapters };
}

/**
 * Computes the current translation status and valid cached translations for a chapter.
 * Validates each cached BlockTranslation against the current block's sourceHash.
 */
export async function getChapterTranslationSnapshot(chapterId: string) {
  const loaded = await loadBookBlocks(chapterId);
  if (!loaded) return null;

  const { book, blocks } = loaded;

  const [cachedRows, latestTask] = await Promise.all([
    prisma.blockTranslation.findMany({
      where: {
        bookId: chapterId,
        language: SARVAM_TARGET_LANGUAGE,
        script: SARVAM_OUTPUT_SCRIPT,
        promptVersion: TRANSLATION_PROMPT_VERSION,
      },
      orderBy: { blockId: 'asc' },
    }),
    prisma.chapterTranslationTask.findFirst({
      where: {
        chapterId,
        language: SARVAM_TARGET_LANGUAGE,
        script: SARVAM_OUTPUT_SCRIPT,
        promptVersion: TRANSLATION_PROMPT_VERSION,
      },
      orderBy: { updatedAt: 'desc' },
    }),
  ]);

  const cachedByBlockId = new Map(cachedRows.map((r) => [r.blockId, r]));
  const translations: Record<number, string> = {};
  const missingBlocks: Block[] = [];

  for (const block of blocks) {
    const expectedHash = hashBlockSource(block);
    const cached = cachedByBlockId.get(block.id);
    if (cached && cached.sourceHash === expectedHash) {
      translations[block.id] = cached.translatedText;
    } else {
      missingBlocks.push(block);
    }
  }

  const totalBlocks = blocks.length;
  const translatedCount = Object.keys(translations).length;
  const isComplete = totalBlocks > 0 && translatedCount === totalBlocks;

  let status: ChapterTranslationAvailability;
  if (isComplete) {
    status = 'COMPLETED';
  } else if (latestTask?.status === 'PROCESSING') {
    status = 'PROCESSING';
  } else if (latestTask?.status === 'PENDING') {
    status = 'QUEUED';
  } else if (latestTask?.status === 'FAILED') {
    status = translatedCount > 0 ? 'PARTIALLY_TRANSLATED' : 'FAILED';
  } else if (translatedCount > 0) {
    status = 'PARTIALLY_TRANSLATED';
  } else {
    status = 'NOT_TRANSLATED';
  }

  return {
    book,
    blocks,
    totalBlocks,
    translatedCount,
    isComplete,
    status,
    translations,
    missingBlocks,
    latestTask,
  };
}
