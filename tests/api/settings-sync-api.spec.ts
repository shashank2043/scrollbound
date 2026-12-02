import { test, expect } from '@playwright/test';

test.describe('Settings, Auth, & Sync API Integration Contracts', () => {
  test('GET /api/auth/me returns null user without session', async ({ request }) => {
    const response = await request.get('/api/auth/me');
    expect(response.status()).toBe(200);
    const data = await response.json();
    expect(data.user).toBeNull();
  });

  test('GET /api/sync returns 401 Unauthorized without session', async ({ request }) => {
    const response = await request.get('/api/sync');
    expect(response.status()).toBe(401);
  });

  test('POST /api/sync returns 401 Unauthorized without session', async ({ request }) => {
    const response = await request.post('/api/sync', {
      data: { actions: [] },
    });
    expect(response.status()).toBe(401);
  });

  test('POST /api/settings returns 401 Unauthorized without session', async ({ request }) => {
    const response = await request.post('/api/settings', {
      data: { fontSize: 18 },
    });
    expect(response.status()).toBe(401);
  });

  test('POST /api/settings/themes returns 401 Unauthorized without session', async ({ request }) => {
    const response = await request.post('/api/settings/themes', {
      data: { name: 'E2E Theme', bg: '#000000', text: '#ffffff', font: 'serif' },
    });
    expect(response.status()).toBe(401);
  });

  test('DELETE /api/settings/themes returns 401 Unauthorized without session', async ({ request }) => {
    const response = await request.delete('/api/settings/themes?name=E2E%20Theme');
    expect(response.status()).toBe(401);
  });

  test('GET /api/auth/profile returns 401 Unauthorized without session', async ({ request }) => {
    const response = await request.get('/api/auth/profile');
    expect(response.status()).toBe(401);
  });

  test('DELETE /api/auth/profile returns 401 Unauthorized without session', async ({ request }) => {
    const response = await request.delete('/api/auth/profile');
    expect(response.status()).toBe(401);
  });

  test('GET /api/admin/stats returns 401 Unauthorized without session', async ({ request }) => {
    const response = await request.get('/api/admin/stats');
    expect(response.status()).toBe(401);
  });
});
