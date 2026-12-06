import crypto from 'crypto';
import { Block } from '../types';
import { SAFE_BATCH_MAX_CHARS, TRANSLATION_PROMPT_VERSION } from './constants';
import { SarvamTranslateFn, translateWithRetry, translateWithSarvam } from './sarvamClient';

export interface BlockBatch {
  batchIndex: number;
  blocks: Block[];
  blockIds: number[];
  sourceHash: string;
}

/**
 * Computes a deterministic SHA-256 hash for a single block's translatable content.
 */
export function hashBlockSource(block: Pick<Block, 'type' | 'text'>): string {
  return crypto
    .createHash('sha256')
    .update(`${TRANSLATION_PROMPT_VERSION}:${block.type}:${block.text}`)
    .digest('hex');
}

/**
 * Computes a deterministic SHA-256 hash for an ordered list of blocks in a batch.
 */
export function hashBatchSource(blocks: Array<Pick<Block, 'id' | 'type' | 'text'>>): string {
  const payload = blocks.map((b) => `${b.id}:${b.type}:${b.text}`).join('\n');
  return crypto
    .createHash('sha256')
    .update(`${TRANSLATION_PROMPT_VERSION}:${payload}`)
    .digest('hex');
}

/**
 * Groups blocks into safe batches that fit within Sarvam Mayura's 1,000-character limit.
 * Never splits a paragraph across batches unless a single block itself exceeds SAFE_BATCH_MAX_CHARS.
 */
export function createSafeBatches(
  blocks: Block[],
  maxChars: number = SAFE_BATCH_MAX_CHARS
): BlockBatch[] {
  const batches: BlockBatch[] = [];
  let currentBlocks: Block[] = [];
  let currentLength = 0;

  const flushBatch = () => {
    if (currentBlocks.length === 0) return;
    batches.push({
      batchIndex: batches.length,
      blocks: currentBlocks,
      blockIds: currentBlocks.map((b) => b.id),
      sourceHash: hashBatchSource(currentBlocks),
    });
    currentBlocks = [];
    currentLength = 0;
  };

  for (const block of blocks) {
    const markerOverhead = `[#${block.id}]\n\n`.length;
    const blockCost = block.text.length + markerOverhead;

    // If adding this block would exceed maxChars and we already have blocks, flush first
    if (currentBlocks.length > 0 && currentLength + blockCost > maxChars) {
      flushBatch();
    }

    // If a single block exceeds maxChars, put it in its own batch (handled by sentence-splitter)
    if (blockCost > maxChars) {
      flushBatch();
      batches.push({
        batchIndex: batches.length,
        blocks: [block],
        blockIds: [block.id],
        sourceHash: hashBatchSource([block]),
      });
      continue;
    }

    currentBlocks.push(block);
    currentLength += blockCost;
  }

  flushBatch();
  return batches;
}

/**
 * Splits an oversized single block into sentence-bounded chunks <= maxChars.
 */
export function splitLongTextOnSentences(text: string, maxChars: number = SAFE_BATCH_MAX_CHARS): string[] {
  if (text.length <= maxChars) return [text];

  const sentences = text.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || [text];
  const segments: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      if (current.trim()) {
        segments.push(current.trim());
        current = '';
      }
      // Hard-wrap by word boundary if a single sentence exceeds maxChars
      const words = sentence.split(/\s+/);
      let line = '';
      for (const word of words) {
        if (line.length + word.length + 1 > maxChars) {
          if (line.trim()) segments.push(line.trim());
          line = word.length > maxChars ? word.slice(0, maxChars) : word;
        } else {
          line = line ? `${line} ${word}` : word;
        }
      }
      if (line.trim()) segments.push(line.trim());
      continue;
    }

    if (current.length + sentence.length > maxChars) {
      if (current.trim()) segments.push(current.trim());
      current = sentence;
    } else {
      current += sentence;
    }
  }

  if (current.trim()) {
    segments.push(current.trim());
  }

  return segments;
}

/**
 * Parses marker-delimited translation output back into a map of blockId -> translatedText.
 * Returns null if any expected blockId is missing or empty, triggering safe per-block fallback.
 */
export function parseMarkedTranslation(
  translatedText: string,
  expectedBlockIds: number[]
): Map<number, string> | null {
  const result = new Map<number, string>();
  const markerRegex = /\[#(\d+)\]\s*/g;
  const matches = Array.from(translatedText.matchAll(markerRegex));

  if (matches.length !== expectedBlockIds.length) {
    return null;
  }

  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    const parsedId = parseInt(match[1], 10);
    if (parsedId !== expectedBlockIds[i]) {
      return null;
    }

    const start = (match.index ?? 0) + match[0].length;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? translatedText.length) : translatedText.length;
    const segment = translatedText.slice(start, end).trim();
    if (!segment) {
      return null;
    }
    result.set(parsedId, segment);
  }

  return result;
}

/**
 * Translates a batch of blocks with strict block-ID alignment validation.
 * - Empty/whitespace-only blocks are preserved as-is without wasting API calls.
 * - Multi-block batches use `[#id]` markers; if the model alters markers, it safely
 *   falls back to translating each block individually so ordering/IDs are never corrupted.
 */
export async function translateBlockBatch(
  blocks: Block[],
  translateFn: SarvamTranslateFn = translateWithSarvam
): Promise<Map<number, string>> {
  const output = new Map<number, string>();
  const nonEmptyBlocks: Block[] = [];

  for (const b of blocks) {
    if (!b.text || !b.text.trim()) {
      output.set(b.id, b.text);
    } else {
      nonEmptyBlocks.push(b);
    }
  }

  if (nonEmptyBlocks.length === 0) {
    return output;
  }

  // Single block (potentially oversized)
  if (nonEmptyBlocks.length === 1) {
    const block = nonEmptyBlocks[0];
    const segments = splitLongTextOnSentences(block.text, SAFE_BATCH_MAX_CHARS);
    const translatedSegments: string[] = [];
    for (const seg of segments) {
      const res = await translateWithRetry({ input: seg }, translateFn);
      translatedSegments.push(res.translated_text.trim());
    }
    output.set(block.id, translatedSegments.join(' '));
    return output;
  }

  // Multi-block batch with explicit block ID markers
  const markedInput = nonEmptyBlocks.map((b) => `[#${b.id}]\n${b.text}`).join('\n\n');
  if (markedInput.length <= SAFE_BATCH_MAX_CHARS) {
    const res = await translateWithRetry({ input: markedInput }, translateFn);
    const parsed = parseMarkedTranslation(
      res.translated_text,
      nonEmptyBlocks.map((b) => b.id)
    );
    if (parsed) {
      for (const [id, text] of parsed.entries()) {
        output.set(id, text);
      }
      return output;
    }
  }

  // Safe fallback: translate each block individually to guarantee 1-to-1 block alignment
  for (const block of nonEmptyBlocks) {
    const segments = splitLongTextOnSentences(block.text, SAFE_BATCH_MAX_CHARS);
    const translatedSegments: string[] = [];
    for (const seg of segments) {
      const res = await translateWithRetry({ input: seg }, translateFn);
      translatedSegments.push(res.translated_text.trim());
    }
    output.set(block.id, translatedSegments.join(' '));
  }

  return output;
}
