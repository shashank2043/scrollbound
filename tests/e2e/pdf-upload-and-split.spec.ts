import { test, expect } from '@playwright/test';
import { buildMinimalPdfBuffer, setupAuthenticatedSession } from './helpers/mock-session';

test.describe('PDF Upload, Auto-Split Methods, Visual Splitter, & Deduplication', () => {
  test('user can upload a PDF, choose keyword vs outline split, divide a block, clear breakpoints, and save split chapters', async ({
    page,
  }) => {
    let batchRequestCalled = false;
    let savedChapterCount = 0;

    await setupAuthenticatedSession(page, { books: [] });

    await page.route('**/api/books/batch', async (route) => {
      batchRequestCalled = true;
      const body = route.request().postDataJSON();
      savedChapterCount = Array.isArray(body?.chapters) ? body.chapters.length : 0;
      await route.fallback();
    });

    await page.goto('/');
    await expect(page.getByRole('banner').getByRole('button', { name: 'Account menu' })).toBeVisible();

    // Open Add Book Modal
    const addBookBtn = page.getByRole('banner').getByRole('button', { name: 'Add a new PDF novel' });
    await addBookBtn.click();
    await expect(page.getByRole('heading', { name: 'Add New Book' })).toBeVisible();

    // Generate a real 2-page PDF with distinct chapter headings and body paragraphs
    const pdfBuffer = buildMinimalPdfBuffer([
      [
        'Chapter 1: The Awakening',
        'It was a cold winter night when the stars fell across the northern ridge.',
        'Chapter 2: The Crimson Seal',
        'He looked at the sky and wondered how long the seal would hold.',
      ],
      [
        'Part 3: The Rising Storm. A dark shadow crept across the valley.',
        'The villagers fled in terror toward the stone citadel.',
      ],
    ]);

    const fileInput = page.locator('input[type="file"][accept*="pdf"]');
    await fileInput.setInputFiles({
      name: 'Sample_Chronicle.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuffer,
    });

    // Title auto-fills from filename
    const titleInput = page.locator('input[type="text"]').first();
    await expect(titleInput).toHaveValue('Sample Chronicle');

    // Click Continue to Chapters
    await page.getByRole('button', { name: /Continue to Chapters/i }).click();

    // Step 2: ChapterSplitReview opens
    await expect(page.getByRole('heading', { name: 'Organize Novel Chapters' })).toBeVisible({
      timeout: 15000,
    });

    // Verify Auto-Split Method selector is visible
    await expect(page.getByText('Auto-Split Method')).toBeVisible();
    const outlineBtn = page.getByRole('button', { name: /Document Outline/i });
    await expect(outlineBtn).toBeDisabled(); // Minimal PDF has no embedded outline

    const byKeywordBtn = page.getByRole('button', { name: /By Keyword/i });
    await expect(byKeywordBtn).toBeVisible();
    await byKeywordBtn.click();

    // Test user choosing keyword ("Part") and clicking Auto-Split
    const keywordInput = page.getByPlaceholder(/Enter split keyword/i);
    await keywordInput.fill('Part');
    await page.getByRole('button', { name: 'Auto-Split', exact: true }).click();

    // Switch back to Chapter keyword via quick-pick chip
    await page.getByRole('button', { name: 'Chapter', exact: true }).click();

    // Test Visual Content Splitter: Search for "Rising Storm"
    const searchInput = page.getByPlaceholder(/Search text in novel/i);
    await searchInput.fill('Rising Storm');
    await expect(page.getByText('1/1')).toBeVisible();

    // Test Divide Block (splitting a block containing text from two chapters)
    const divideBtn = page.getByRole('button', { name: 'Divide Block' }).first();
    await divideBtn.click();
    await expect(page.getByText(/Divide Block #\d+ into Two Blocks/i)).toBeVisible();

    // Part 1 & Part 2 textareas
    const part1Box = page.getByPlaceholder('Text belonging to preceding chapter...');
    const part2Box = page.getByPlaceholder('Text belonging to next chapter...');
    await part1Box.fill('Chapter 2: The Crimson Seal.');
    await part2Box.fill('Part 3: The Rising Storm. A dark shadow crept across the valley.');

    await page.getByRole('button', { name: 'Confirm Block Division' }).click();
    await expect(page.getByText(/Divide Block #\d+ into Two Blocks/i)).not.toBeVisible();

    // Test themed Jump to Chapter dropdown
    const jumpDropdownBtn = page.locator('button[aria-haspopup="listbox"]');
    await jumpDropdownBtn.click();
    await expect(page.locator('[role="listbox"]')).toBeVisible();
    await page.locator('[role="option"]').first().click();

    // Test Remove All Breakpoints & Confirmation
    await page.getByRole('button', { name: 'Remove All Breakpoints' }).first().click();
    await expect(page.getByText(/Remove all \d+ chapter breakpoints/i)).toBeVisible();
    await page.getByRole('button', { name: 'Yes, Remove All Breakpoints' }).click();
    await expect(page.getByText('1 Chapters Active')).toBeVisible();

    // Re-scan using Chapter keyword so we have multiple chapters to save
    await page.getByRole('button', { name: 'Chapter', exact: true }).click();

    // Confirm and save split chapters
    await page.getByRole('button', { name: /Confirm Split/i }).click();

    // Wait for modal to close and book card to appear
    await expect(page.getByRole('heading', { name: 'Organize Novel Chapters' })).not.toBeVisible({
      timeout: 15000,
    });
    expect(batchRequestCalled).toBe(true);
    expect(savedChapterCount).toBeGreaterThanOrEqual(2);
    await expect(page.getByText('Sample Chronicle').first()).toBeVisible();
  });

  test('shows Duplicate Book Warning modal when user re-uploads an existing book and saves on confirmation', async ({
    page,
  }) => {
    await setupAuthenticatedSession(page, {
      books: [],
      isDuplicateForUser: true,
      hasGlobalContent: true,
    });

    let postBookPayload: any = null;
    await page.route('**/api/books', async (route) => {
      if (route.request().method() === 'POST') {
        postBookPayload = route.request().postDataJSON();
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            book: { ...postBookPayload, createdAt: Date.now(), updatedAt: Date.now() },
          }),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ books: [], progressMap: {} }),
        });
      }
    });

    await page.goto('/');
    await expect(page.getByRole('banner').getByRole('button', { name: 'Account menu' })).toBeVisible();
    await page.getByRole('banner').getByRole('button', { name: 'Add a new PDF novel' }).click();

    const pdfBuffer = buildMinimalPdfBuffer([['Just a single continuous story paragraph.']]);
    await page.locator('input[type="file"][accept*="pdf"]').setInputFiles({
      name: 'Duplicate_Novel.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuffer,
    });

    await page.getByRole('button', { name: /Continue to Chapters/i }).click();
    await expect(page.getByRole('heading', { name: 'Organize Novel Chapters' })).toBeVisible({
      timeout: 15000,
    });

    // Switch to Single Continuous Novel mode
    await page.getByRole('button', { name: /Single Continuous Novel/i }).click();
    await page.getByRole('button', { name: /Import Continuous Novel/i }).click();

    // Verify Duplicate Book Warning Modal appears
    await expect(page.getByRole('heading', { name: 'Duplicate Book Detected' })).toBeVisible();
    await page.getByRole('button', { name: /Continue/i }).click();

    await expect(page.getByRole('heading', { name: 'Duplicate Book Detected' })).not.toBeVisible();
    expect(postBookPayload).not.toBeNull();
    // Deduplicated upload reuses existing contentSourceId with 0 new chunks uploaded
    expect(postBookPayload.contentSourceId).toBe('src_existing_e2e');
    expect(postBookPayload.chunks).toEqual([]);
  });
});
