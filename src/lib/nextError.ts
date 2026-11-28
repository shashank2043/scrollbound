/**
 * Helper to identify Next.js internal control-flow errors
 * (e.g. NEXT_PRERENDER_INTERRUPTED, NEXT_REDIRECT, NEXT_NOT_FOUND, DYNAMIC_SERVER_USAGE).
 * These errors are used internally by Next.js App Router for prerendering bailouts
 * and navigation, and MUST be rethrown rather than swallowed or logged.
 */
export function isNextControlFlowError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if ('digest' in err && typeof (err as any).digest === 'string') {
    const digest = (err as any).digest;
    return (
      digest.startsWith('NEXT_') ||
      digest === 'DYNAMIC_SERVER_USAGE' ||
      digest.includes('PRERENDER') ||
      digest.includes('BAILOUT')
    );
  }
  return false;
}
