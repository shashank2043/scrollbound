import { createHash } from 'crypto';

/**
 * Synchronous SHA-256 hash computation for Node.js test suites and backend tasks.
 */
export function computeBlocksContentHashSync(blocks: { text: string }[]): string {
  if (!blocks || blocks.length === 0) return '';
  const normalized = blocks
    .map((b) => b.text.trim().toLowerCase())
    .filter((t) => t.length > 0)
    .join('\n');
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}
