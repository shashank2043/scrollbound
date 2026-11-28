import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createChunksFromBlocks } from '../../src/lib/db';
import { Block } from '../../src/lib/types';
import { formatDuration, aopLogged } from '../../src/lib/aspects/loggingAspect';

describe('Reader Chunking & AOP Aspect Engine', () => {
  it('createChunksFromBlocks splits 130 text blocks into 50-item chunks', () => {
    const blocks: Block[] = Array.from({ length: 130 }, (_, i) => ({
      id: i,
      type: 'paragraph',
      text: `Paragraph ${i + 1}`,
    }));
    const chunks = createChunksFromBlocks('demo_book', blocks, 0);
    assert.strictEqual(chunks.length, 3);
    assert.strictEqual(chunks[0].id, 'demo_book:0');
    assert.strictEqual(chunks[0].blocks.length, 50);
    assert.strictEqual(chunks[1].id, 'demo_book:1');
    assert.strictEqual(chunks[1].blocks.length, 50);
    assert.strictEqual(chunks[2].id, 'demo_book:2');
    assert.strictEqual(chunks[2].blocks.length, 30);
  });

  it('Reading progress calculation formulas clamp within 0% to 100%', () => {
    function calcProgress(currentBlock: number, totalBlocks: number): number {
      if (totalBlocks <= 0) return 0;
      const pct = Math.round((currentBlock / totalBlocks) * 100);
      return Math.min(100, Math.max(0, pct));
    }

    assert.strictEqual(calcProgress(0, 100), 0);
    assert.strictEqual(calcProgress(50, 100), 50);
    assert.strictEqual(calcProgress(100, 100), 100);
    assert.strictEqual(calcProgress(120, 100), 100);
    assert.strictEqual(calcProgress(-5, 100), 0);
    assert.strictEqual(calcProgress(10, 0), 0);
  });

  it('formatDuration formats milliseconds and seconds correctly', () => {
    assert.strictEqual(formatDuration(45), '45ms');
    assert.strictEqual(formatDuration(0), '0ms');
    assert.strictEqual(formatDuration(1500), '1.50s (1500ms)');
  });

  it('aopLogged wraps target function, executes proceed, and preserves return value', async () => {
    const multiply = async (a: number, b: number) => a * b;
    const wrapped = aopLogged('multiplyAspect', undefined, multiply);
    const result = await wrapped(6, 7);
    assert.strictEqual(result, 42);
  });

  it('aopLogged propagates target function errors cleanly', async () => {
    const failureTarget = async () => {
      throw new Error('Database pool error');
    };
    const wrapped = aopLogged('failureAspect', undefined, failureTarget);
    await assert.rejects(async () => {
      await wrapped();
    }, /Database pool error/);
  });
});
