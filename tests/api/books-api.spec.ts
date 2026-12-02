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

  test('POST /api/books returns 401 Unauthorized without session', async ({ request }) => {
    const response = await request.post('/api/books', {
      data: { id: 'test_b1', title: 'Test', chunks: [] },
    });
    expect(response.status()).toBe(401);
  });

  test('POST /api/books/batch returns 401 Unauthorized without session', async ({ request }) => {
    const response = await request.post('/api/books/batch', {
      data: { chapters: [{ id: 'ch1', title: 'Ch 1' }] },
    });
    expect(response.status()).toBe(401);
  });

  test('POST /api/books/[bookId]/chunks returns 401 Unauthorized without session', async ({ request }) => {
    const response = await request.post('/api/books/unauth_book/chunks', {
      data: { chunks: [] },
    });
    expect(response.status()).toBe(401);
  });

  test('POST /api/books/[bookId]/progress returns 401 Unauthorized without session', async ({ request }) => {
    const response = await request.post('/api/books/unauth_book/progress', {
      data: { blockId: 0, offset: 0, percent: 0 },
    });
    expect(response.status()).toBe(401);
  });

  test('POST /api/books/[bookId]/bookmarks returns 401 Unauthorized without session', async ({ request }) => {
    const response = await request.post('/api/books/unauth_book/bookmarks', {
      data: { id: 'bm1', blockId: 0, snippet: 'test' },
    });
    expect(response.status()).toBe(401);
  });

  test('POST /api/books/[bookId]/split returns 401 Unauthorized without session', async ({ request }) => {
    const response = await request.post('/api/books/unauth_book/split', {
      data: { chapters: [] },
    });
    expect(response.status()).toBe(401);
  });

  test('PATCH /api/books/[bookId]/public returns 401 Unauthorized for unauthenticated caller', async ({ request }) => {
    const response = await request.patch('/api/books/unauthenticated_book_id/public', {
      data: { isPublic: true },
    });
    expect(response.status()).toBe(401);
  });
});
