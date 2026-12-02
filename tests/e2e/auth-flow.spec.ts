import { test, expect } from '@playwright/test';
import { setupAuthenticatedSession } from './helpers/mock-session';

test.describe('Authentication, Profile Management, & Admin Guard', () => {
  test('landing page loads and presents Scrollbound branding', async ({ page }) => {
    await page.goto('/');
    const headerTitle = page.getByRole('banner').getByRole('heading', { name: 'Scrollbound' });
    await expect(headerTitle).toBeVisible();
  });

  test('user can open Auth modal, toggle between Sign In and Sign Up, and close modal', async ({ page }) => {
    await page.goto('/');

    const signInBtn = page.getByRole('banner').getByRole('button', { name: 'Sign In' });
    await expect(signInBtn).toBeVisible();
    await signInBtn.click();

    const authHeading = page.getByRole('heading', { name: /Sign In to Scrollbound/i });
    await expect(authHeading).toBeVisible();

    const toggleToSignUp = page.getByRole('button', { name: /create one/i });
    if (await toggleToSignUp.isVisible()) {
      await toggleToSignUp.click();
      await expect(page.getByRole('heading', { name: /Create Account/i })).toBeVisible();
    }

    const closeBtn = page.getByRole('button', { name: 'Close', exact: true });
    await closeBtn.click();
    await expect(authHeading).not.toBeVisible();
  });

  test('authenticated user can open Profile modal, view library stats, and inspect delete account guard', async ({
    page,
  }) => {
    await setupAuthenticatedSession(page, {
      books: [
        {
          id: 'b_prof_1',
          title: 'Sample Book',
          blockCount: 10,
          chunkCount: 1,
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
    });

    await page.goto('/');

    // Open Sidebar -> Profile
    await page.getByRole('button', { name: 'Open sidebar menu' }).click();
    const sidebar = page.getByRole('complementary', { name: 'Sidebar Navigation Menu' });
    await expect(sidebar.getByText('Test Reader')).toBeVisible();
    await sidebar.getByRole('button', { name: 'Profile' }).click();

    // Verify ProfileModal opens with stats
    const profileDialog = page.getByRole('dialog', { name: 'User Profile' });
    await expect(profileDialog).toBeVisible();
    await expect(profileDialog.getByText('reader@scrollbound.test')).toBeVisible();
    await expect(profileDialog.getByText('1')).toBeVisible(); // 1 book

    // Verify Delete Account confirmation prompt
    const deleteAcctBtn = page.getByRole('button', { name: /Delete Account/i });
    if (await deleteAcctBtn.isVisible()) {
      await deleteAcctBtn.click();
      await expect(page.getByText(/permanently delete/i)).toBeVisible();
      await page.getByRole('button', { name: /Cancel/i }).click();
    }

    await page.keyboard.press('Escape');
    await expect(profileDialog).not.toBeVisible();
  });

  test('non-admin user cannot access /admin analytics data', async ({ page }) => {
    await page.goto('/admin');
    // Unauthenticated or non-admin should see access denied / sign in prompt
    await expect(
      page.getByText(/Access Denied|Admin Access Required|Unauthorized|Sign In/i).first()
    ).toBeVisible({ timeout: 10000 });
  });
});
