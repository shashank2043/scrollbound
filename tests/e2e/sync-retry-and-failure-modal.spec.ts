import { test, expect } from '@playwright/test';
import { setupAuthenticatedSession } from './helpers/mock-session';

test.describe('Sync Engine Retries, Smart Progress Deduplication, & SyncFailureModal', () => {
  const testBook = {
    id: 'book_sync_e2e',
    title: 'Sync Test Novel',
    blockCount: 25,
    chunkCount: 1,
    createdAt: 1000,
    updatedAt: 1000,
  };

  test('SyncFailureModal Retry in Foreground flushes ALL pending/failed actions like Sync Now', async ({
    page,
  }) => {
    let syncPostPayloads: any[] = [];
    let progressAttempts = 0;
    let allowSyncToSucceed = false;

    await setupAuthenticatedSession(page, { books: [testBook] });

    await page.route('**/api/books/book_sync_e2e', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ book: testBook }),
      });
    });

    await page.route('**/api/books/book_sync_e2e/chunks/0', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          chunk: {
            id: 'book_sync_e2e:0',
            bookId: 'book_sync_e2e',
            index: 0,
            blocks: Array.from({ length: 25 }, (_, i) => ({
              id: i,
              type: 'paragraph',
              text: `Block ${i}: Detailed narrative content for sync retry verification across scrolling viewport.`,
            })),
          },
        }),
      });
    });

    await page.route('**/api/books/book_sync_e2e/progress', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ progress: null }),
        });
      } else {
        progressAttempts++;
        await route.fulfill({ status: 500, body: JSON.stringify({ error: 'Simulated outage' }) });
      }
    });

    await page.route('**/api/books/book_sync_e2e/bookmarks**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ bookmarks: [] }),
      });
    });

    await page.route('**/api/sync', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ syncLog: [], serverTime: Date.now() }),
        });
      } else {
        const body = route.request().postDataJSON();
        syncPostPayloads.push(body);
        if (!allowSyncToSucceed) {
          await route.fulfill({ status: 500, body: JSON.stringify({ error: 'Cloud unreachable' }) });
        } else {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              success: true,
              processed: Array.isArray(body?.actions) ? body.actions.length : 0,
            }),
          });
        }
      }
    });

    await page.goto('/read/book_sync_e2e');
    await expect(page.getByText(/Block 0:/)).toBeVisible();

    // Wait briefly for AuthContext to unlock sync engine
    await page.waitForTimeout(300);

    // Seed an extra pending SAVE_SETTINGS action in localStorage so the queue has multiple pending items
    await page.evaluate(() => {
      const existing = JSON.parse(localStorage.getItem('scrollbound_sync_log_v1') || '[]');
      existing.push({
        id: 'sync_pending_extra_1',
        action: 'SAVE_SETTINGS',
        payload: { settings: { fontSize: 22 } },
        timestamp: Date.now() - 1000,
        status: 'pending',
        retryCount: 0,
      });
      localStorage.setItem('scrollbound_sync_log_v1', JSON.stringify(existing));
    });

    // Scroll to trigger failed progress -> 3 automatic retries (0ms -> 2s -> 5s = ~7s)
    await page.evaluate(() => {
      window.scrollTo(0, 700);
      window.dispatchEvent(new Event('scroll'));
    });

    // Wait for SyncFailureModal to appear after 3 automatic tries exhaust
    const modalHeading = page.getByRole('heading', {
      name: /Cloud Upload Failed \(3 Tries Exhausted\)/i,
    });
    await expect(modalHeading).toBeVisible({ timeout: 20000 });
    expect(progressAttempts).toBeGreaterThanOrEqual(1);

    // Verify modal acknowledges multiple pending actions in the queue
    await expect(page.getByText(/total pending\/failed actions in queue/i)).toBeVisible();

    // Now allow /api/sync to succeed and click "Retry in Foreground"
    allowSyncToSucceed = true;
    syncPostPayloads = [];

    await page.getByRole('button', { name: 'Retry in Foreground' }).click();

    // Verify success banner and modal auto-dismissal
    await expect(page.getByText(/Cloud upload successful! Synchronized\./i)).toBeVisible({
      timeout: 5000,
    });
    await expect(modalHeading).not.toBeVisible({ timeout: 5000 });

    // Verify POST /api/sync received ALL pending actions (both SAVE_SETTINGS and UPDATE_PROGRESS)
    expect(syncPostPayloads.length).toBeGreaterThanOrEqual(1);
    const lastPayloadActions = syncPostPayloads[syncPostPayloads.length - 1].actions;
    const actionTypes = lastPayloadActions.map((a: any) => a.action);
    expect(actionTypes).toContain('SAVE_SETTINGS');
    expect(actionTypes).toContain('UPDATE_PROGRESS');

    // Verify all entries in localStorage sync log are now 'synced'
    const remainingPending = await page.evaluate(() => {
      const log = JSON.parse(localStorage.getItem('scrollbound_sync_log_v1') || '[]');
      return log.filter((e: any) => e.status !== 'synced');
    });
    expect(remainingPending).toHaveLength(0);
  });

  test('SyncSettingsModal Sync Now button flushes all pending/failed actions in outbox', async ({
    page,
  }) => {
    let flushedCount = 0;
    await setupAuthenticatedSession(page, { books: [] });

    await page.route('**/api/sync', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ syncLog: [], serverTime: Date.now() }),
        });
      } else {
        const body = route.request().postDataJSON();
        flushedCount = Array.isArray(body?.actions) ? body.actions.length : 0;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, processed: flushedCount }),
        });
      }
    });

    await page.goto('/');
    await expect(page.getByRole('banner').getByRole('button', { name: 'Account menu' })).toBeVisible();
    // Wait for AuthContext sync unlock and initial reconciliation to settle
    await page.waitForTimeout(400);

    // Seed failed & pending entries in localStorage
    await page.evaluate(() => {
      localStorage.setItem(
        'scrollbound_sync_log_v1',
        JSON.stringify([
          {
            id: 'sync_fail_1',
            action: 'UPDATE_PROGRESS',
            payload: { bookId: 'b1', blockId: 12, offset: 0, percent: 50, updatedAt: Date.now() },
            timestamp: Date.now() - 2000,
            status: 'failed',
            retryCount: 3,
          },
          {
            id: 'sync_pend_2',
            action: 'SAVE_SETTINGS',
            payload: { settings: { fontSize: 19 } },
            timestamp: Date.now() - 1000,
            status: 'pending',
            retryCount: 0,
          },
        ])
      );
    });

    // Open Cloud & Local Sync Modal via Sidebar
    await page.getByRole('button', { name: 'Open sidebar menu' }).click();
    await page
      .getByRole('complementary', { name: 'Sidebar Navigation Menu' })
      .getByRole('button', { name: /cloud & local sync/i })
      .click();

    await expect(page.getByRole('heading', { name: /Cloud & Local Sync/i })).toBeVisible();

    const syncNowBtn = page.getByRole('button', { name: /Sync Now/i });
    await expect(syncNowBtn).toBeVisible();
    await syncNowBtn.click();

    await expect(syncNowBtn).not.toBeVisible({ timeout: 5000 });
    expect(flushedCount).toBe(2);
  });
});
