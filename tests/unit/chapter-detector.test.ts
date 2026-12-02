import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  detectChapters,
  recalculateBoundaries,
  sliceBlocksForChapters,
  splitBlockIntoTwo,
  ChapterSuggestion,
} from '../../src/lib/chapterDetector';
import { Block, PdfOutlineItem } from '../../src/lib/types';

describe('Chapter Detection Engine', () => {
  const sampleBlocks: Block[] = [
    { id: 0, type: 'paragraph', text: 'Introduction text before any chapter starts.' },
    { id: 1, type: 'paragraph', text: 'More background context.' },
    { id: 2, type: 'heading', text: 'Chapter 1: The Awakening' },
    { id: 3, type: 'paragraph', text: 'It was a cold winter night when the stars fell.' },
    { id: 4, type: 'paragraph', text: 'He looked at the sky and wondered.' },
    { id: 5, type: 'heading', text: 'Chapter 2: The Crimson Seal' },
    { id: 6, type: 'paragraph', text: 'The second day began with tension in the air.' },
    { id: 7, type: 'heading', text: 'Chapter 1408: The Far Realm' },
    { id: 8, type: 'paragraph', text: 'Thousands of cycles had passed.' },
    { id: 9, type: 'heading', text: 'Epilogue' },
    { id: 10, type: 'paragraph', text: 'And thus the world was restored.' },
  ];

  it('detects standard chapters with automatic prologue when block 0 is not a chapter', () => {
    const suggestions = detectChapters(sampleBlocks);

    assert.strictEqual(suggestions.length, 5); // Prologue + Chapter 1 + Chapter 2 + Chapter 1408 + Epilogue
    assert.strictEqual(suggestions[0].title, 'Prologue / Opening');
    assert.strictEqual(suggestions[0].startBlockIndex, 0);
    assert.strictEqual(suggestions[0].endBlockIndex, 2);

    assert.strictEqual(suggestions[1].title, 'Chapter 1: The Awakening');
    assert.strictEqual(suggestions[1].startBlockIndex, 2);
    assert.strictEqual(suggestions[1].endBlockIndex, 5);

    assert.strictEqual(suggestions[2].title, 'Chapter 2: The Crimson Seal');
    assert.strictEqual(suggestions[2].startBlockIndex, 5);
    assert.strictEqual(suggestions[2].endBlockIndex, 7);

    assert.strictEqual(suggestions[3].title, 'Chapter 1408: The Far Realm');
    assert.strictEqual(suggestions[3].startBlockIndex, 7);
    assert.strictEqual(suggestions[3].endBlockIndex, 9);

    assert.strictEqual(suggestions[4].title, 'Epilogue');
    assert.strictEqual(suggestions[4].startBlockIndex, 9);
    assert.strictEqual(suggestions[4].endBlockIndex, 11);
  });

  it('detects chapters using user-specified keyword pattern like "Chapter 1408"', () => {
    const suggestions = detectChapters(sampleBlocks, { keyword: 'Chapter 1408' });

    assert.ok(suggestions.length >= 3);
    const hasFarRealm = suggestions.some((s) => s.title.includes('Chapter 1408'));
    assert.strictEqual(hasFarRealm, true);
  });

  it('allows user to manually adjust boundaries, delete a chapter, and add a chapter', () => {
    const suggestions = detectChapters(sampleBlocks);
    assert.strictEqual(suggestions.length, 5);

    // Simulate user deleting Chapter 2 (suggestions[2])
    const withoutChap2 = suggestions.filter((_, idx) => idx !== 2);

    // Recalculate
    const updated = recalculateBoundaries(withoutChap2, sampleBlocks.length);
    assert.strictEqual(updated.length, 4);
    assert.strictEqual(updated[0].startBlockIndex, 0);
    assert.strictEqual(updated[updated.length - 1].endBlockIndex, sampleBlocks.length);

    // Chapter 1 should now span from block 2 to block 7 (where Chapter 1408 starts)
    assert.strictEqual(updated[1].startBlockIndex, 2);
    assert.strictEqual(updated[1].endBlockIndex, 7);
  });

  it('correctly slices blocks for each chapter and resets relative block IDs', () => {
    const suggestions = detectChapters(sampleBlocks);
    const sliced = sliceBlocksForChapters(sampleBlocks, suggestions);

    assert.strictEqual(sliced.length, 5);
    assert.strictEqual(sliced[1].blocks.length, 3);
    assert.strictEqual(sliced[1].blocks[0].id, 0);
    assert.strictEqual(sliced[1].blocks[0].text, 'Chapter 1: The Awakening');
    assert.strictEqual(sliced[1].blocks[1].id, 1);
    assert.strictEqual(sliced[1].blocks[2].id, 2);
  });

  it('handles novels with no chapter keywords gracefully as a single Full Novel suggestion', () => {
    const plainBlocks: Block[] = [
      { id: 0, type: 'paragraph', text: 'This is a continuous story without chapter markers.' },
      { id: 1, type: 'paragraph', text: 'It continues for pages and pages.' },
    ];

    const suggestions = detectChapters(plainBlocks);
    assert.strictEqual(suggestions.length, 1);
    assert.strictEqual(suggestions[0].title, 'Full Novel');
    assert.strictEqual(suggestions[0].startBlockIndex, 0);
    assert.strictEqual(suggestions[0].endBlockIndex, 2);
  });

  it('supports visual breakpoint placement at specific content blocks and reorders boundaries', () => {
    const initial = detectChapters(sampleBlocks);
    
    const customBreak: ChapterSuggestion = {
      id: 'custom_cut_1',
      title: 'Chapter 1.5: Winter Stars',
      startBlockIndex: 4,
      endBlockIndex: sampleBlocks.length,
      previewSnippet: sampleBlocks[4].text.slice(0, 100),
    };

    const updated = recalculateBoundaries([...initial, customBreak], sampleBlocks.length);
    assert.strictEqual(updated.length, initial.length + 1);

    const chapBefore = updated.find((s) => s.startBlockIndex === 2);
    const customChap = updated.find((s) => s.startBlockIndex === 4);
    const chapAfter = updated.find((s) => s.startBlockIndex === 5);

    assert.ok(chapBefore);
    assert.ok(customChap);
    assert.ok(chapAfter);

    assert.strictEqual(chapBefore!.endBlockIndex, 4);
    assert.strictEqual(customChap!.startBlockIndex, 4);
    assert.strictEqual(customChap!.endBlockIndex, 5);
    assert.strictEqual(chapAfter!.startBlockIndex, 5);
  });

  it('splits a single block into two separate blocks when text spans across chapter boundaries', () => {
    const mixedBlocks: Block[] = [
      { id: 0, type: 'heading', text: 'Chapter 1: The Beginning' },
      { id: 1, type: 'paragraph', text: 'He reached the mountaintop after a long climb.' },
      {
        id: 2,
        type: 'paragraph',
        text: 'And that was the final battle of the era. Chapter 2: The Rising Storm. A dark shadow crept across the valley.',
      },
      { id: 3, type: 'paragraph', text: 'The villagers fled in terror.' },
    ];

    const initialSuggestions: ChapterSuggestion[] = [
      {
        id: 'chap_1',
        title: 'Chapter 1: The Beginning',
        startBlockIndex: 0,
        endBlockIndex: mixedBlocks.length,
        previewSnippet: 'Chapter 1',
      },
    ];

    const partA = 'And that was the final battle of the era.';
    const partB = 'Chapter 2: The Rising Storm. A dark shadow crept across the valley.';

    const result = splitBlockIntoTwo(
      mixedBlocks,
      2,
      partA,
      partB,
      initialSuggestions,
      true,
      'Chapter 2: The Rising Storm'
    );

    assert.strictEqual(result.blocks.length, 5);
    assert.strictEqual(result.blocks[2].id, 2);
    assert.strictEqual(result.blocks[2].text, partA);

    assert.strictEqual(result.blocks[3].id, 3);
    assert.strictEqual(result.blocks[3].type, 'heading');
    assert.strictEqual(result.blocks[3].text, partB);

    assert.strictEqual(result.blocks[4].id, 4);
    assert.strictEqual(result.blocks[4].text, 'The villagers fled in terror.');

    assert.strictEqual(result.suggestions.length, 2);
    assert.strictEqual(result.suggestions[0].startBlockIndex, 0);
    assert.strictEqual(result.suggestions[0].endBlockIndex, 3);

    assert.strictEqual(result.suggestions[1].title, 'Chapter 2: The Rising Storm');
    assert.strictEqual(result.suggestions[1].startBlockIndex, 3);
    assert.strictEqual(result.suggestions[1].endBlockIndex, 5);

    assert.throws(() => {
      splitBlockIntoTwo(mixedBlocks, 2, '', 'Part B', initialSuggestions);
    }, /Both split parts must contain non-empty text/);
  });

  it('detects chapters from PDF document outline using destination page numbers', () => {
    const blocksWithPages: Block[] = [
      { id: 0, type: 'paragraph', text: 'Front matter text', pageNumber: 1 },
      { id: 1, type: 'paragraph', text: 'More preface', pageNumber: 2 },
      { id: 2, type: 'heading', text: 'Chapter One', pageNumber: 3 },
      { id: 3, type: 'paragraph', text: 'Body paragraph of chapter 1', pageNumber: 3 },
      { id: 4, type: 'heading', text: 'So Be It', pageNumber: 10 },
      { id: 5, type: 'paragraph', text: 'Manuscript diary entry', pageNumber: 10 },
      { id: 6, type: 'heading', text: 'Chapter Two', pageNumber: 15 },
    ];

    const outline: PdfOutlineItem[] = [
      { title: 'Chapter One', pageNumber: 3 },
      { title: 'So Be It', pageNumber: 10 },
      { title: 'Chapter Two', pageNumber: 15 },
    ];

    const suggestions = detectChapters(blocksWithPages, { pdfOutline: outline });

    assert.strictEqual(suggestions.length, 4);
    assert.strictEqual(suggestions[0].title, 'Prologue / Front Matter');
    assert.strictEqual(suggestions[0].startBlockIndex, 0);
    assert.strictEqual(suggestions[0].endBlockIndex, 2);

    assert.strictEqual(suggestions[1].title, 'Chapter One');
    assert.strictEqual(suggestions[1].startBlockIndex, 2);
    assert.strictEqual(suggestions[1].endBlockIndex, 4);

    assert.strictEqual(suggestions[2].title, 'So Be It');
    assert.strictEqual(suggestions[2].startBlockIndex, 4);
    assert.strictEqual(suggestions[2].endBlockIndex, 6);

    assert.strictEqual(suggestions[3].title, 'Chapter Two');
    assert.strictEqual(suggestions[3].startBlockIndex, 6);
    assert.strictEqual(suggestions[3].endBlockIndex, 7);
  });

  it('respects explicit mode: "keyword" even when pdfOutline is provided', () => {
    const blocksWithPages: Block[] = [
      { id: 0, type: 'heading', text: 'Part 1: Dawn', pageNumber: 1 },
      { id: 1, type: 'paragraph', text: 'Opening scene.', pageNumber: 1 },
      { id: 2, type: 'heading', text: 'Part 2: Dusk', pageNumber: 2 },
      { id: 3, type: 'paragraph', text: 'Closing scene.', pageNumber: 2 },
    ];

    const outline: PdfOutlineItem[] = [
      { title: 'Outline Only Entry', pageNumber: 1 },
    ];

    const keywordSuggestions = detectChapters(blocksWithPages, {
      mode: 'keyword',
      keyword: 'Part',
      pdfOutline: outline,
    });

    assert.strictEqual(keywordSuggestions.length, 2);
    assert.strictEqual(keywordSuggestions[0].title, 'Part 1: Dawn');
    assert.strictEqual(keywordSuggestions[1].title, 'Part 2: Dusk');
  });
});
