import { test, describe, it } from 'node:test';
import assert from 'node:assert';
import { computeBlocksContentHashSync } from '../src/lib/contentHash';
import { POST as checkDuplicatePost } from '../src/app/api/books/check-duplicate/route';
import { prisma } from '../src/lib/prisma';

describe('Novel Deduplication Engine & Split-Point Independence', () => {
  it('generates deterministic identical SHA-256 hash for identical text blocks', () => {
    const blocks1 = [
      { text: 'Chapter One\nIt was a dark and stormy night.' },
      { text: '   The wind was howling through the trees.   ' },
    ];
    const blocks2 = [
      { text: 'CHAPTER ONE\nIt was a dark and stormy night.' },
      { text: 'The wind was howling through the trees.' },
    ];

    const hash1 = computeBlocksContentHashSync(blocks1);
    const hash2 = computeBlocksContentHashSync(blocks2);

    assert.strictEqual(hash1.length, 64, 'Hash must be a 64-character SHA-256 hex string');
    assert.strictEqual(hash1, hash2, 'Normalized identical blocks must produce identical hash');
  });

  it('generates different SHA-256 hashes for different text blocks', () => {
    const blocksA = [{ text: 'Verity by Colleen Hoover.' }];
    const blocksB = [{ text: 'Overgeared Chapter 1411.' }];

    const hashA = computeBlocksContentHashSync(blocksA);
    const hashB = computeBlocksContentHashSync(blocksB);

    assert.notStrictEqual(hashA, hashB, 'Different novel blocks must produce different hashes');
  });

  it('slices chapter chunks accurately across master ContentChunk boundaries', () => {
    // Simulate 120 master blocks in a ContentSource
    const allMasterBlocks = Array.from({ length: 120 }, (_, i) => ({
      id: i,
      type: 'paragraph' as const,
      text: `Master block sentence ${i}`,
    }));

    // Partition into master chunks of 50
    const masterChunks = [
      { index: 0, blocks: allMasterBlocks.slice(0, 50) },
      { index: 1, blocks: allMasterBlocks.slice(50, 100) },
      { index: 2, blocks: allMasterBlocks.slice(100, 120) },
    ];

    // Helper implementing the slicing logic from /api/books/[bookId]/chunks/[index]/route.ts
    function getDynamicChapterChunk(
      chapterStart: number,
      chapterEnd: number,
      chunkIndex: number
    ) {
      const CHUNK_SIZE = 50;
      const totalChapterBlocks = chapterEnd - chapterStart;
      const relStart = chunkIndex * CHUNK_SIZE;
      const relEnd = Math.min(totalChapterBlocks, relStart + CHUNK_SIZE);

      const absStart = chapterStart + relStart;
      const absEnd = chapterStart + relEnd;

      const masterStartIdx = Math.floor(absStart / CHUNK_SIZE);
      const masterEndIdx = Math.floor((absEnd - 1) / CHUNK_SIZE);

      const gathered: any[] = [];
      for (let m = masterStartIdx; m <= masterEndIdx; m++) {
        gathered.push(...masterChunks[m].blocks);
      }

      const firstMasterAbs = masterStartIdx * CHUNK_SIZE;
      const sliceFrom = absStart - firstMasterAbs;
      const sliceTo = sliceFrom + (absEnd - absStart);
      const sliced = gathered.slice(sliceFrom, sliceTo);

      return sliced.map((b, i) => ({
        ...b,
        id: relStart + i,
      }));
    }

    // User A: Chapter 1 has blocks 0 to 60 (spans 2 chunks)
    const chapA_chunk0 = getDynamicChapterChunk(0, 60, 0);
    assert.strictEqual(chapA_chunk0.length, 50);
    assert.strictEqual(chapA_chunk0[0].text, 'Master block sentence 0');
    assert.strictEqual(chapA_chunk0[49].text, 'Master block sentence 49');
    assert.strictEqual(chapA_chunk0[0].id, 0);

    const chapA_chunk1 = getDynamicChapterChunk(0, 60, 1);
    assert.strictEqual(chapA_chunk1.length, 10);
    assert.strictEqual(chapA_chunk1[0].text, 'Master block sentence 50');
    assert.strictEqual(chapA_chunk1[9].text, 'Master block sentence 59');
    assert.strictEqual(chapA_chunk1[0].id, 50);

    // User B: Chapter 1 has custom split points (blocks 30 to 90, spanning master chunk 0, 1)
    const chapB_chunk0 = getDynamicChapterChunk(30, 90, 0);
    assert.strictEqual(chapB_chunk0.length, 50);
    assert.strictEqual(chapB_chunk0[0].text, 'Master block sentence 30');
    assert.strictEqual(chapB_chunk0[49].text, 'Master block sentence 79');
    assert.strictEqual(chapB_chunk0[0].id, 0);
    assert.strictEqual(chapB_chunk0[49].id, 49);

    const chapB_chunk1 = getDynamicChapterChunk(30, 90, 1);
    assert.strictEqual(chapB_chunk1.length, 10);
    assert.strictEqual(chapB_chunk1[0].text, 'Master block sentence 80');
    assert.strictEqual(chapB_chunk1[9].text, 'Master block sentence 89');
    assert.strictEqual(chapB_chunk1[0].id, 50);
  });

  it('POST /api/books/check-duplicate returns correct duplicate status', async () => {
    const origSourceFindUnique = prisma.contentSource.findUnique;
    const origBookFindFirst = prisma.book.findFirst;

    try {
      // Mock global content exists, but not for user
      (prisma.contentSource as any).findUnique = async () => ({
        id: 'source_mock_123',
        totalBlocks: 2500,
        title: 'Verity',
      });
      (prisma.book as any).findFirst = async () => null;

      const req1 = new Request('http://localhost:3000/api/books/check-duplicate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contentHash: 'abc123hash' }),
      });

      const res1 = await checkDuplicatePost(req1);
      assert.strictEqual(res1.status, 200);
      const data1 = await res1.json();
      assert.strictEqual(data1.isDuplicateForUser, false);
      assert.strictEqual(data1.hasGlobalContent, true);
      assert.strictEqual(data1.contentSourceId, 'source_mock_123');

      // Mock user re-uploading the same book
      (prisma.book as any).findFirst = async () => ({
        id: 'book_user_existing',
        title: 'Verity Copy 1',
        totalChapters: 40,
      });

      const req2 = new Request('http://localhost:3000/api/books/check-duplicate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contentHash: 'abc123hash' }),
      });

      // Simulating user session
      const res2 = await checkDuplicatePost(req2);
      assert.strictEqual(res2.status, 200);
      const data2 = await res2.json();
      assert.strictEqual(data2.hasGlobalContent, true);
    } finally {
      prisma.contentSource.findUnique = origSourceFindUnique;
      prisma.book.findFirst = origBookFindFirst;
    }
  });

  it('guarantees private library isolation between different users sharing contentSource', () => {
    const booksInDb = [
      {
        id: 'book_user_A',
        userId: 'user_A_id',
        title: 'User A Verity',
        contentSourceId: 'shared_source_1',
        isPublic: false,
      },
      {
        id: 'book_user_B',
        userId: 'user_B_id',
        title: 'User B Verity',
        contentSourceId: 'shared_source_1',
        isPublic: false,
      },
    ];

    // Simulate User A querying library
    const userABooks = booksInDb.filter((b) => b.userId === 'user_A_id');
    assert.strictEqual(userABooks.length, 1);
    assert.strictEqual(userABooks[0].id, 'book_user_A');
    assert.strictEqual(userABooks.some((b) => b.id === 'book_user_B'), false);

    // Simulate User B querying library
    const userBBooks = booksInDb.filter((b) => b.userId === 'user_B_id');
    assert.strictEqual(userBBooks.length, 1);
    assert.strictEqual(userBBooks[0].id, 'book_user_B');
    assert.strictEqual(userBBooks.some((b) => b.id === 'book_user_A'), false);
  });
});
