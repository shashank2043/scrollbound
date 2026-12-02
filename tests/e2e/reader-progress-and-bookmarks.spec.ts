import { test, expect } from '@playwright/test';
import { setupAuthenticatedSession } from './helpers/mock-session';

test.describe('Reader, Reading Progress Persistence, Chapter Navigation, & Bookmarks', () => {
  const sampleChapter1 = {
    id: 'chap_e2e_1',
    title: 'Test Novel - Chapter 1',
    chapterTitle: 'Chapter 1: First Steps',
    parentId: 'novel_e2e_1',
    chapterIndex: 0,
    totalChapters: 2,
    prevBookId: null,
    nextBookId: 'chap_e2e_2',
    blockCount: 25,
    chunkCount: 1,
    createdAt: 1000,
    updatedAt: 1000,
  };

  const sampleChapter2 = {
    id: 'chap_e2e_2',
    title: 'Test Novel - Chapter 2',
    chapterTitle: 'Chapter 2: Second Wind',
    parentId: 'novel_e2e_1',
    chapterIndex: 1,
    totalChapters: 2,
    prevBookId: 'chap_e2e_1',
    nextBookId: null,
    blockCount: 2,
    chunkCount: 1,
    createdAt: 1000,
    updatedAt: 1000,
  };

  const sampleBlocks = [
    { id: 0, type: 'heading', text: 'Chapter 1: First Steps' },
    ...Array.from({ length: 24 }, (_, idx) => ({
      id: idx + 1,
      type: 'paragraph',
      text: `Paragraph ${idx + 1}: Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.`,
    })),
  ];

  test('renders reader blocks, updates and persists reading progress locally and to cloud API, and manages bookmarks', async ({
    page,
  }) => {
    let progressPostPayloads: any[] = [];
    let bookmarkRequests: string[] = [];

    await setupAuthenticatedSession(page, {
      books: [sampleChapter1, sampleChapter2],
    });

    await page.route('**/api/books/chap_e2e_1', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ book: sampleChapter1 }),
      });
    });

    await page.route('**/api/books/chap_e2e_1/chunks/0', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          chunk: { id: 'chap_e2e_1:0', bookId: 'chap_e2e_1', index: 0, blocks: sampleBlocks },
        }),
      });
    });

    await page.route('**/api/books/chap_e2e_1/progress', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ progress: null }),
        });
      } else {
        progressPostPayloads.push(route.request().postDataJSON());
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true }),
        });
      }
    });

    await page.route('**/api/books/chap_e2e_1/bookmarks**', async (route) => {
      const method = route.request().method();
      bookmarkRequests.push(method);
      if (method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ bookmarks: [] }),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true }),
        });
      }
    });

    await page.goto('/read/chap_e2e_1');

    // Verify chapter content renders
    await expect(page.getByText('Chapter 1: First Steps').first()).toBeVisible();
    await expect(page.getByText(/Paragraph 24:/)).toBeVisible();

    // Wait briefly for initial restoration & AuthContext sync unlock to settle
    await page.waitForTimeout(300);

    // Scroll down to trigger reading progress update
    await page.evaluate(() => {
      window.scrollTo(0, 700);
      window.dispatchEvent(new Event('scroll'));
    });
    await page.waitForTimeout(1800); // Wait for 1200ms progress debounce + background POST

    // Verify localStorage progress was saved
    const storedProgress = await page.evaluate(() => {
      const raw = localStorage.getItem('scrollbound_progress_chap_e2e_1');
      return raw ? JSON.parse(raw) : null;
    });
    expect(storedProgress).not.toBeNull();
    expect(storedProgress.bookId).toBe('chap_e2e_1');
    expect(progressPostPayloads.length).toBeGreaterThanOrEqual(1);

    // Scroll back up to reveal ReaderToolbar, then open Bookmarks Drawer
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      window.dispatchEvent(new Event('scroll'));
    });
    await page.getByRole('button', { name: /Bookmarks/i }).click();
    await expect(page.getByRole('heading', { name: /Bookmarks/i })).toBeVisible();

    // Add a bookmark with a note
    await page.getByRole('button', { name: /Bookmark Current Spot/i }).click();
    const noteBox = page.getByPlaceholder(/Optional note/i);
    await expect(noteBox).toBeVisible();
    await noteBox.fill('Key clue here');
    await page.getByRole('button', { name: /Save Bookmark/i }).click();
    await expect(page.getByText('Key clue here')).toBeVisible();

    // Close Bookmarks Drawer
    await page.getByRole('button', { name: 'Close bookmarks' }).click();
    await expect(page.getByRole('heading', { name: /Bookmarks/i })).not.toBeVisible();

    // Verify Next Chapter navigation link is present
    const nextChapterLink = page.getByRole('link', { name: /Next/i }).first();
    await expect(nextChapterLink).toHaveAttribute('href', '/read/chap_e2e_2');
  });
});
