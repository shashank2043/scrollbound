import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { isOwner } from '@/lib/owner';
import { isNextControlFlowError } from '@/lib/nextError';
import { runWorkerTick } from '@/lib/translation/worker';

/**
 * POST /api/translation/worker/tick
 * Advances pending NovelTranslationJob batches within a serverless-safe time budget.
 * Authorized by either `Authorization: Bearer <TRANSLATION_WORKER_SECRET>` (for cron)
 * or an authenticated owner session.
 */
export async function POST(request: Request) {
  try {
    const workerSecret = process.env.TRANSLATION_WORKER_SECRET?.trim();
    const authHeader = request.headers.get('authorization');
    const hasValidSecret =
      Boolean(workerSecret) && authHeader === `Bearer ${workerSecret}`;

    if (!hasValidSecret) {
      const user = await getCurrentUser(request);
      if (!user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      if (!isOwner(user)) {
        return NextResponse.json(
          { error: 'Forbidden: Only the owner or worker secret can trigger worker ticks.' },
          { status: 403 }
        );
      }
    }

    const body = await request.json().catch(() => ({}));
    const jobId = typeof body?.jobId === 'string' ? body.jobId : undefined;

    const result = await runWorkerTick({
      jobId,
      maxBatches: 5,
      timeBudgetMs: 18_000,
    });

    return NextResponse.json(result);
  } catch (err: unknown) {
    if (isNextControlFlowError(err)) throw err;
    const msg = err instanceof Error ? err.message : 'Worker tick failed.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
