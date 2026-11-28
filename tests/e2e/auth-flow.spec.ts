import { test, expect } from '@playwright/test';

test.describe('Authentication & Guest Access Flow', () => {
  test('landing page loads and presents Scrollbound branding', async ({ page }) => {
    await page.goto('/');
    const headerTitle = page.getByRole('banner').getByRole('heading', { name: 'Scrollbound' });
    await expect(headerTitle).toBeVisible();
  });

  test('user can open Auth modal, toggle between Sign In and Sign Up, and close modal', async ({ page }) => {
    await page.goto('/');

    // Locate Sign In button in header
    const signInBtn = page.getByRole('banner').getByRole('button', { name: 'Sign In' });
    await expect(signInBtn).toBeVisible();
    await signInBtn.click();

    // Verify Auth Modal is displayed with Sign In heading
    const authHeading = page.getByRole('heading', { name: /Sign In to Scrollbound/i });
    await expect(authHeading).toBeVisible();

    // Toggle to Sign Up / Create Account mode if available
    const toggleToSignUp = page.getByRole('button', { name: /create one/i });
    if (await toggleToSignUp.isVisible()) {
      await toggleToSignUp.click();
      await expect(page.getByRole('heading', { name: /Create Account/i })).toBeVisible();
    }

    // Close the modal
    const closeBtn = page.getByRole('button', { name: 'Close', exact: true });
    await closeBtn.click();
    await expect(authHeading).not.toBeVisible();
  });
});
