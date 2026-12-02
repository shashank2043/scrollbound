import { test, expect } from '@playwright/test';
import { setupAuthenticatedSession } from './helpers/mock-session';

test.describe('Library Navigation, Search, Delete, & Backup Export', () => {
  test('user can open and close the flyout sidebar menu', async ({ page }) => {
    await page.goto('/');

    const openSidebarBtn = page.getByRole('button', { name: 'Open sidebar menu' });
    await expect(openSidebarBtn).toBeVisible();
    await openSidebarBtn.click();

    const sidebar = page.getByRole('complementary', { name: 'Sidebar Navigation Menu' });
    await expect(sidebar).toBeVisible();

    await expect(sidebar.getByRole('button', { name: /my library/i })).toBeVisible();
    await expect(sidebar.getByRole('button', { name: /public library/i })).toBeVisible();
    await expect(sidebar.getByRole('button', { name: /appearance & themes/i })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(sidebar).not.toBeInViewport();
  });

  test('user can switch between My Library and Public Library tabs', async ({ page }) => {
    await page.goto('/');

    const header = page.getByRole('banner');
    const myLibraryBtn = header.getByRole('button', { name: 'My Library' });
    const publicLibraryBtn = header.getByRole('button', { name: 'Public Library' });

    await expect(myLibraryBtn).toBeVisible();
    await expect(publicLibraryBtn).toBeVisible();

    await publicLibraryBtn.click();
    await expect(publicLibraryBtn).toHaveClass(/bg-blue-600/);

    await myLibraryBtn.click();
    await expect(myLibraryBtn).toHaveClass(/bg-blue-600/);
  });

  test('user can search books, delete a book with confirmation modal, and open Backup modal', async ({
    page,
  }) => {
    const mockBooks = [
      {
        id: 'book_del_1',
        title: 'Crimson Chronicle',
        blockCount: 100,
        chunkCount: 2,
        createdAt: 1000,
        updatedAt: 1000,
      },
      {
        id: 'book_keep_2',
        title: 'Azure Odyssey',
        blockCount: 50,
        chunkCount: 1,
        createdAt: 2000,
        updatedAt: 2000,
      },
    ];

    await setupAuthenticatedSession(page, { books: mockBooks });

    let deleteCalled = false;
    await page.route('**/api/books/book_del_1', async (route) => {
      if (route.request().method() === 'DELETE') {
        deleteCalled = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true }),
        });
      } else {
        await route.continue();
      }
    });

    await page.goto('/');
    await expect(page.getByText('Crimson Chronicle')).toBeVisible();
    await expect(page.getByText('Azure Odyssey')).toBeVisible();

    // Test library search filter
    const searchBox = page.getByPlaceholder(/Search/i).first();
    if (await searchBox.isVisible()) {
      await searchBox.fill('Crimson');
      await expect(page.getByText('Crimson Chronicle')).toBeVisible();
      await expect(page.getByText('Azure Odyssey')).not.toBeVisible();
      await searchBox.fill('');
    }

    // Open Book actions menu on first book -> Delete Book -> Confirm
    await page.getByRole('button', { name: 'Book actions menu' }).first().click();
    await page.getByRole('button', { name: /Delete/i }).first().click();

    await expect(page.getByRole('heading', { name: 'Delete Book' })).toBeVisible();
    await page.getByRole('button', { name: 'Delete Book' }).click();

    await expect.poll(() => deleteCalled).toBe(true);
    await expect(page.getByText('Crimson Chronicle')).not.toBeVisible();

    // Open Backup & Export Modal from Sidebar
    await page.getByRole('button', { name: 'Open sidebar menu' }).click();
    await page
      .getByRole('complementary', { name: 'Sidebar Navigation Menu' })
      .getByRole('button', { name: /Database Backup & Export/i })
      .click();

    await expect(page.getByRole('heading', { name: 'Data Backup & Safety' })).toBeVisible();
    await page.getByRole('button', { name: 'Close', exact: true }).first().click();
  });
});
