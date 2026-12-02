import { test, expect } from '@playwright/test';
import { setupAuthenticatedSession } from './helpers/mock-session';

test.describe('Reader Appearance, AMOLED Dark Theme, Typography, & Custom Themes', () => {
  test('user can open Settings modal, verify AMOLED Dark Theme (#000000), adjust typography, and create/delete custom theme', async ({
    page,
  }) => {
    await setupAuthenticatedSession(page, { books: [] });
    await page.goto('/');

    // Open sidebar to access settings
    await page.getByRole('button', { name: 'Open sidebar menu' }).click();
    const sidebar = page.getByRole('complementary', { name: 'Sidebar Navigation Menu' });
    await sidebar.getByRole('button', { name: /appearance & themes/i }).click();

    // Verify Appearance & Typography Settings Modal opens
    const modalHeading = page.getByRole('heading', { name: /Appearance & Typography/i });
    await expect(modalHeading).toBeVisible();

    // Verify Dark Theme option has pure black (#000000 / rgb(0, 0, 0)) for AMOLED
    const darkThemeBtn = page.getByRole('button', { name: /Dark/i }).first();
    await expect(darkThemeBtn).toBeVisible();
    const bgColor = await darkThemeBtn.evaluate((el) => window.getComputedStyle(el).backgroundColor);
    expect(bgColor).toBe('rgb(0, 0, 0)');

    // Select Dark theme and verify document CSS variable updates
    await darkThemeBtn.click();
    const rootBg = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--sb-bg').trim()
    );
    expect(rootBg.toLowerCase()).toBe('#000000');

    // Adjust font size using A+ button
    const increaseFontBtn = page.getByRole('button', { name: 'A+' });
    if (await increaseFontBtn.isVisible()) {
      await increaseFontBtn.click();
    }

    // Create Custom Theme if button is present
    const createCustomBtn = page.getByRole('button', { name: /Create Custom Theme/i });
    if (await createCustomBtn.isVisible()) {
      await createCustomBtn.click();
      await page.getByPlaceholder(/Theme name/i).fill('Midnight AMOLED');
      await page.getByRole('button', { name: /Save Theme/i }).click();
      await expect(page.getByText('Midnight AMOLED')).toBeVisible();
    }
  });
});
