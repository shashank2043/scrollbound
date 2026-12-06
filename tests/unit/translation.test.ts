import { describe, it } from 'node:test';
import assert from 'node:assert';
import { isOwner, isOwnerConfigured } from '../../src/lib/owner';
import {
  createSafeBatches,
  hashBlockSource,
  parseMarkedTranslation,
  splitLongTextOnSentences,
  translateBlockBatch,
} from '../../src/lib/translation/batcher';
import { SAFE_BATCH_MAX_CHARS, SARVAM_MAX_INPUT_CHARS } from '../../src/lib/translation/constants';
import { SarvamApiError, translateWithRetry } from '../../src/lib/translation/sarvamClient';
import {
  GET as chapterTranslationGet,
  POST as chapterTranslationPost,
} from '../../src/app/api/books/[bookId]/chapters/[chapterId]/translation/route';
import {
  GET as novelTranslationGet,
  POST as novelTranslationPost,
} from '../../src/app/api/books/[bookId]/translation/novel/route';
import { POST as workerTickPost } from '../../src/app/api/translation/worker/tick/route';
import { Block } from '../../src/lib/types';

describe('Owner-Only Authorization', () => {
  it('fails closed when no owner env var is configured', () => {
    const prevEmail = process.env.SCROLLBOUND_OWNER_EMAIL;
    const prevId = process.env.SCROLLBOUND_OWNER_USER_ID;
    delete process.env.SCROLLBOUND_OWNER_EMAIL;
    delete process.env.SCROLLBOUND_OWNER_USER_ID;

    try {
      assert.strictEqual(isOwnerConfigured(), false);
      assert.strictEqual(isOwner({ id: 'u1', email: 'shashankpulluri1@gmail.com' }), false);
    } finally {
      if (prevEmail !== undefined) process.env.SCROLLBOUND_OWNER_EMAIL = prevEmail;
      if (prevId !== undefined) process.env.SCROLLBOUND_OWNER_USER_ID = prevId;
    }
  });

  it('authorizes only the configured owner email or userId', () => {
    const prevEmail = process.env.SCROLLBOUND_OWNER_EMAIL;
    const prevId = process.env.SCROLLBOUND_OWNER_USER_ID;
    process.env.SCROLLBOUND_OWNER_EMAIL = 'owner@scrollbound.app';
    process.env.SCROLLBOUND_OWNER_USER_ID = 'owner-uuid-123';

    try {
      assert.strictEqual(isOwnerConfigured(), true);
      assert.strictEqual(isOwner({ id: 'u-other', email: 'OWNER@scrollbound.app ' }), true);
      assert.strictEqual(isOwner({ id: 'owner-uuid-123', email: 'other@example.com' }), true);
      assert.strictEqual(isOwner({ id: 'u-other', email: 'admin@scrollbound.app' }), false);
      assert.strictEqual(isOwner(null), false);
    } finally {
      if (prevEmail !== undefined) process.env.SCROLLBOUND_OWNER_EMAIL = prevEmail;
      else delete process.env.SCROLLBOUND_OWNER_EMAIL;
      if (prevId !== undefined) process.env.SCROLLBOUND_OWNER_USER_ID = prevId;
      else delete process.env.SCROLLBOUND_OWNER_USER_ID;
    }
  });
});

describe('Translation Endpoint Security Contracts', () => {
  it('returns 401 for unauthenticated chapter translation GET and POST', async () => {
    const getReq = new Request('http://localhost:3000/api/books/b1/chapters/c1/translation');
    const getRes = await chapterTranslationGet(getReq, {
      params: Promise.resolve({ bookId: 'b1', chapterId: 'c1' }),
    });
    assert.strictEqual(getRes.status, 401);

    const postReq = new Request('http://localhost:3000/api/books/b1/chapters/c1/translation', {
      method: 'POST',
    });
    const postRes = await chapterTranslationPost(postReq, {
      params: Promise.resolve({ bookId: 'b1', chapterId: 'c1' }),
    });
    assert.strictEqual(postRes.status, 401);
  });

  it('returns 401 for unauthenticated novel translation GET/POST and worker tick POST', async () => {
    const getRes = await novelTranslationGet(
      new Request('http://localhost:3000/api/books/b1/translation/novel'),
      { params: Promise.resolve({ bookId: 'b1' }) }
    );
    assert.strictEqual(getRes.status, 401);

    const postRes = await novelTranslationPost(
      new Request('http://localhost:3000/api/books/b1/translation/novel', {
        method: 'POST',
        body: JSON.stringify({ action: 'start' }),
      }),
      { params: Promise.resolve({ bookId: 'b1' }) }
    );
    assert.strictEqual(postRes.status, 401);

    const tickRes = await workerTickPost(
      new Request('http://localhost:3000/api/translation/worker/tick', { method: 'POST' })
    );
    assert.strictEqual(tickRes.status, 401);
  });
});

describe('Sarvam Batching, Hashing & Block Alignment', () => {
  it('creates safe batches within Sarvam 1,000-char limit and preserves block order/IDs', () => {
    const blocks: Block[] = Array.from({ length: 12 }, (_, i) => ({
      id: i,
      type: i === 0 ? 'heading' : 'paragraph',
      text: `Paragraph ${i}: What are you doing? Have you eaten yet? `.repeat(4).trim(),
    }));

    const batches = createSafeBatches(blocks);
    assert(batches.length > 1, 'Should split into multiple safe batches');

    const reconstructedIds: number[] = [];
    for (const batch of batches) {
      const payload = batch.blocks.map((b) => `[#${b.id}]\n${b.text}`).join('\n\n');
      assert(
        payload.length <= SARVAM_MAX_INPUT_CHARS,
        `Batch payload (${payload.length}) must not exceed ${SARVAM_MAX_INPUT_CHARS} chars`
      );
      reconstructedIds.push(...batch.blockIds);
    }

    assert.deepStrictEqual(
      reconstructedIds,
      blocks.map((b) => b.id),
      'All block IDs and ordering must be preserved'
    );
  });

  it('splits oversized single blocks on sentence boundaries', () => {
    const longText = 'This is sentence one. '.repeat(80).trim();
    const parts = splitLongTextOnSentences(longText, SAFE_BATCH_MAX_CHARS);
    assert(parts.length > 1);
    for (const part of parts) {
      assert(part.length <= SAFE_BATCH_MAX_CHARS);
    }
    assert.strictEqual(parts.join(' '), longText);
  });

  it('validates marked translations strictly and rejects mismatched IDs', () => {
    const valid = parseMarkedTranslation('[#0]\nEm chestunnav?\n\n[#1]\nThinnava?', [0, 1]);
    assert(valid !== null);
    assert.strictEqual(valid.get(0), 'Em chestunnav?');
    assert.strictEqual(valid.get(1), 'Thinnava?');

    const reordered = parseMarkedTranslation('[#1]\nThinnava?\n\n[#0]\nEm chestunnav?', [0, 1]);
    assert.strictEqual(reordered, null);

    const missing = parseMarkedTranslation('[#0]\nEm chestunnav?', [0, 1]);
    assert.strictEqual(missing, null);
  });

  it('falls back to per-block translation when Sarvam alters markers', async () => {
    const blocks: Block[] = [
      { id: 0, type: 'heading', text: 'Chapter One' },
      { id: 1, type: 'paragraph', text: 'What are you doing?' },
    ];

    const calls: string[] = [];
    const mockSarvam = async ({ input }: { input: string }) => {
      calls.push(input);
      // First call returns corrupted markers; subsequent per-block calls return clean text
      if (input.includes('[#0]') && input.includes('[#1]')) {
        return { request_id: 'r1', translated_text: 'Modati Adhyayam - Em chestunnav?' };
      }
      if (input === 'Chapter One') {
        return { request_id: 'r2', translated_text: 'Modati Adhyayam' };
      }
      return { request_id: 'r3', translated_text: 'Em chestunnav?' };
    };

    const result = await translateBlockBatch(blocks, mockSarvam);
    assert.strictEqual(calls.length, 3);
    assert.strictEqual(result.get(0), 'Modati Adhyayam');
    assert.strictEqual(result.get(1), 'Em chestunnav?');
    // Original English block objects remain untouched
    assert.strictEqual(blocks[0].text, 'Chapter One');
    assert.strictEqual(blocks[1].text, 'What are you doing?');
  });

  it('invalidates only changed blocks via sourceHash', () => {
    const b1: Block = { id: 0, type: 'paragraph', text: 'Hello world' };
    const b2: Block = { id: 1, type: 'paragraph', text: 'How are you?' };
    const b1Modified: Block = { id: 0, type: 'paragraph', text: 'Hello world!' };

    assert.notStrictEqual(hashBlockSource(b1), hashBlockSource(b1Modified));
    assert.strictEqual(hashBlockSource(b2), hashBlockSource({ ...b2 }));
  });

  it('retries transient Sarvam errors and stops immediately on non-retryable 400 errors', async () => {
    let attempts = 0;
    const res = await translateWithRetry(
      { input: 'Hello' },
      async () => {
        attempts++;
        if (attempts < 2) {
          throw new SarvamApiError('Rate limited', 429, true);
        }
        return { request_id: 'ok', translated_text: 'Namaskaram' };
      },
      3
    );
    assert.strictEqual(attempts, 2);
    assert.strictEqual(res.translated_text, 'Namaskaram');

    let nonRetryAttempts = 0;
    await assert.rejects(
      () =>
        translateWithRetry(
          { input: 'Bad' },
          async () => {
            nonRetryAttempts++;
            throw new SarvamApiError('Bad request', 400, false);
          },
          3
        ),
      /Bad request/
    );
    assert.strictEqual(nonRetryAttempts, 1);
  });
});
