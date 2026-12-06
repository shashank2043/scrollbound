/**
 * Standalone persistent background worker for Scrollbound full-novel translation.
 *
 * Usage:
 *   pnpm worker:translate
 *
 * Polls PostgreSQL for queued/processing NovelTranslationJobs and processes
 * batches sequentially. Safe against restarts, crashes, and concurrent workers.
 */
import 'dotenv/config';
import { runWorkerTick } from '../src/lib/translation/worker';
import { prisma } from '../src/lib/prisma';

let isShuttingDown = false;

function handleSignal(signal: string) {
  console.log(`[TranslationWorker] Received ${signal}, shutting down gracefully...`);
  isShuttingDown = true;
}

process.on('SIGINT', () => handleSignal('SIGINT'));
process.on('SIGTERM', () => handleSignal('SIGTERM'));

async function main() {
  console.log('[TranslationWorker] Started. Polling PostgreSQL for translation jobs...');
  while (!isShuttingDown) {
    try {
      const result = await runWorkerTick({
        maxBatches: 10,
        timeBudgetMs: 25_000,
      });

      if (result.processedBatches > 0) {
        console.log(
          `[TranslationWorker] Processed ${result.processedBatches} batch(es) ` +
            `(succeeded=${result.succeededBatches}, failed=${result.failedBatches}, job=${result.jobId ?? 'none'})`
        );
      }

      if (result.done) {
        await new Promise((r) => setTimeout(r, 3000));
      } else {
        await new Promise((r) => setTimeout(r, 300));
      }
    } catch (err) {
      console.error('[TranslationWorker] Tick error:', err instanceof Error ? err.message : String(err));
      await new Promise((r) => setTimeout(r, 5000));
    }
  }

  await prisma.$disconnect();
  console.log('[TranslationWorker] Stopped.');
}

main().catch((err) => {
  console.error('[TranslationWorker] Fatal error:', err);
  process.exit(1);
});
