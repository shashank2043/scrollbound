/**
 * Computes a deterministic SHA-256 fingerprint for a book's extracted text blocks.
 * Works seamlessly in both Web Browser (Web Crypto API) and Node.js environments.
 */
export async function computeBlocksContentHash(blocks: { text: string }[]): Promise<string> {
  if (!blocks || blocks.length === 0) return '';

  // Extract, trim, and normalize text to lowercase
  const normalized = blocks
    .map((b) => b.text.trim().toLowerCase())
    .filter((t) => t.length > 0)
    .join('\n');

  if (typeof window !== 'undefined' && window.crypto && window.crypto.subtle) {
    const encoder = new TextEncoder();
    const data = encoder.encode(normalized);
    const hashBuffer = await window.crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  } else {
    // Node.js fallback
    const { createHash } = await import('crypto');
    return createHash('sha256').update(normalized, 'utf8').digest('hex');
  }
}

/**
 * Synchronous hash computation for Node.js test suites and backend tasks
 */
export function computeBlocksContentHashSync(blocks: { text: string }[]): string {
  if (!blocks || blocks.length === 0) return '';
  const normalized = blocks
    .map((b) => b.text.trim().toLowerCase())
    .filter((t) => t.length > 0)
    .join('\n');
  const { createHash } = require('crypto');
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}
