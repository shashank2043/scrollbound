import { test, expect } from '@playwright/test';

test.describe('Library Navigation & Sidebar Menu', () => {
  test('user can open and close the flyout sidebar menu', async ({ page }) => {
    await page.goto('/');

    const openSidebarBtn = page.getByRole('button', { name: 'Open sidebar menu' });
    await expect(openSidebarBtn).toBeVisible();
    await openSidebarBtn.click();

    const sidebar = page.getByRole('complementary', { name: 'Sidebar Navigation Menu' });
    await expect(sidebar).toBeVisible();

    // Verify links within sidebar
    await expect(sidebar.getByRole('button', { name: /my library/i })).toBeVisible();
    await expect(sidebar.getByRole('button', { name: /public library/i })).toBeVisible();
    await expect(sidebar.getByRole('button', { name: /appearance & themes/i })).toBeVisible();

    // Press Escape to close sidebar
    await page.keyboard.press('Escape');
    await expect(sidebar).not.toBeInViewport();
  });

  test('user can switch between My Library and Public Library tabs', async ({ page }) => {
    await page.goto('/');

    // Header buttons for tabs
    const header = page.getByRole('banner');
    const myLibraryBtn = header.getByRole('button', { name: 'My Library' });
    const publicLibraryBtn = header.getByRole('button', { name: 'Public Library' });

    await expect(myLibraryBtn).toBeVisible();
    await expect(publicLibraryBtn).toBeVisible();

    // Click Public Library
    await publicLibraryBtn.click();
    await expect(publicLibraryBtn).toHaveClass(/bg-blue-600/);

    // Click My Library
    await myLibraryBtn.click();
    await expect(myLibraryBtn).toHaveClass(/bg-blue-600/);
  });
});
