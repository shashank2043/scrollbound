import { test, expect } from '@playwright/test';

test.describe('Reader Appearance & Theme Settings', () => {
  test('user can open Settings modal and verify AMOLED Dark Theme', async ({ page }) => {
    await page.goto('/');

    // Open sidebar to access settings
    const openSidebarBtn = page.getByRole('button', { name: 'Open sidebar menu' });
    await openSidebarBtn.click();

    const sidebar = page.getByRole('complementary', { name: 'Sidebar Navigation Menu' });
    const settingsBtn = sidebar.getByRole('button', { name: /appearance & themes/i });
    await expect(settingsBtn).toBeVisible();
    await settingsBtn.click();

    // Verify Appearance & Typography Settings Modal opens
    const modalHeading = page.getByRole('heading', { name: /Appearance & Typography/i });
    await expect(modalHeading).toBeVisible();

    // Verify Dark Theme option is available
    const darkThemeBtn = page.getByRole('button', { name: /Dark/i }).first();
    await expect(darkThemeBtn).toBeVisible();

    // Verify background color is pure black (#000000 / rgb(0, 0, 0)) for AMOLED
    const bgColor = await darkThemeBtn.evaluate((el) => window.getComputedStyle(el).backgroundColor);
    expect(bgColor).toBe('rgb(0, 0, 0)');
  });
});
