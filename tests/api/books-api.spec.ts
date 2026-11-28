import { test, expect } from '@playwright/test';

test.describe('Books API Integration Contracts', () => {
  test('GET /api/books/public returns 200 and list of public books', async ({ request }) => {
    const response = await request.get('/api/books/public');
    expect(response.status()).toBe(200);

    const data = await response.json();
    expect(data).toHaveProperty('books');
    expect(Array.isArray(data.books)).toBe(true);
  });

  test('POST /api/books/check-duplicate returns false when contentHash is missing', async ({ request }) => {
    const response = await request.post('/api/books/check-duplicate', {
      data: {},
    });
    expect(response.status()).toBe(200);
    const data = await response.json();
    expect(data.isDuplicateForUser).toBe(false);
    expect(data.hasGlobalContent).toBe(false);
  });

  test('POST /api/books/check-duplicate returns duplicate check result for novel hash', async ({ request }) => {
    const response = await request.post('/api/books/check-duplicate', {
      data: {
        contentHash: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      },
    });
    expect(response.status()).toBe(200);
    const data = await response.json();
    expect(data).toHaveProperty('hasGlobalContent');
    expect(data).toHaveProperty('isDuplicateForUser');
  });

  test('PATCH /api/books/[bookId]/public returns 401 Unauthorized for unauthenticated caller', async ({ request }) => {
    const response = await request.patch('/api/books/unauthenticated_book_id/public', {
      data: { isPublic: true },
    });
    expect(response.status()).toBe(401);
  });
});
