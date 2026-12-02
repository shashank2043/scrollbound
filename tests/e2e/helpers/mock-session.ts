import { Page } from '@playwright/test';

export interface MockUser {
  id: string;
  email: string;
  name: string;
  image?: string | null;
  role?: string;
}

export const DEFAULT_MOCK_USER: MockUser = {
  id: 'user_e2e_123',
  email: 'reader@scrollbound.test',
  name: 'Test Reader',
  image: null,
};

/**
 * Generates a valid, uncompressed PDF-1.4 binary buffer containing the provided
 * lines of text on each page so pdfjs-dist extracts them cleanly in Chromium.
 */
export function buildMinimalPdfBuffer(pagesLines: string[][]): Buffer {
  const objects: string[] = [];
  // 1: Catalog, 2: Pages
  const pageObjIds: number[] = [];
  let nextId = 3;

  for (let p = 0; p < pagesLines.length; p++) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageObjIds.push(pageId);

    const lines = pagesLines[p];
    const streamOps: string[] = ['BT', '/F1 12 Tf'];
    let y = 750;
    for (const line of lines) {
      const escaped = line.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
      streamOps.push(`1 0 0 1 50 ${y} Tm (${escaped}) Tj`);
      y -= 24;
    }
    streamOps.push('ET');
    const streamStr = streamOps.join('\n');

    objects[pageId] = `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${
      3 + pagesLines.length * 2
    } 0 R >> >> >>\nendobj\n`;

    objects[contentId] = `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(
      streamStr,
      'utf8'
    )} >>\nstream\n${streamStr}\nendstream\nendobj\n`;
  }

  const fontId = 3 + pagesLines.length * 2;
  objects[1] = `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`;
  objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds
    .map((id) => `${id} 0 R`)
    .join(' ')}] /Count ${pageObjIds.length} >>\nendobj\n`;
  objects[fontId] = `${fontId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];

  for (let id = 1; id <= fontId; id++) {
    offsets[id] = Buffer.byteLength(pdf, 'utf8');
    pdf += objects[id];
  }

  const xrefStart = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${fontId + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= fontId; id++) {
    pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${fontId + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}

/**
 * Intercepts core API endpoints for deterministic authenticated E2E testing
 * without mutating production or external databases.
 */
export async function setupAuthenticatedSession(
  page: Page,
  options: {
    user?: MockUser;
    books?: any[];
    publicBooks?: any[];
    progressMap?: Record<string, any>;
    isDuplicateForUser?: boolean;
    hasGlobalContent?: boolean;
  } = {}
) {
  const user = options.user || DEFAULT_MOCK_USER;
  const books = [...(options.books || [])];
  const publicBooks = options.publicBooks || [];
  const progressMap = options.progressMap || {};

  await page.route('**/api/auth/get-session', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user,
        session: {
          id: 'sess_e2e_123',
          userId: user.id,
          expiresAt: new Date(Date.now() + 86400_000).toISOString(),
        },
      }),
    });
  });

  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ user }),
    });
  });

  await page.route('**/api/auth/profile', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            ...user,
            createdAt: new Date().toISOString(),
            _count: { books: books.length, bookmarks: 2 },
          },
        }),
      });
    } else {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true }),
      });
    }
  });

  await page.route('**/api/books', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ books, progressMap }),
      });
    } else if (route.request().method() === 'POST') {
      const payload = route.request().postDataJSON();
      const createdBook = {
        ...payload,
        contentSourceId: payload.contentSourceId || 'src_e2e_mock',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      books.unshift(createdBook);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          book: createdBook,
        }),
      });
    } else {
      await route.continue();
    }
  });

  await page.route('**/api/books/batch', async (route) => {
    const payload = route.request().postDataJSON();
    const chapters = Array.isArray(payload?.chapters) ? payload.chapters : [];
    for (const ch of chapters) {
      books.push({ ...ch, createdAt: Date.now(), updatedAt: Date.now() });
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        count: chapters.length,
      }),
    });
  });

  await page.route('**/api/books/public', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ books: publicBooks, progressMap: {} }),
    });
  });

  await page.route('**/api/books/check-duplicate', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        isDuplicateForUser: Boolean(options.isDuplicateForUser),
        hasGlobalContent: Boolean(options.hasGlobalContent),
        contentSourceId: options.hasGlobalContent ? 'src_existing_e2e' : null,
        existingTitle: options.isDuplicateForUser ? 'Existing Novel Copy' : null,
      }),
    });
  });

  await page.route('**/api/settings', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ settings: null, customThemes: [] }),
      });
    } else {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true }),
      });
    }
  });

  await page.route('**/api/settings/themes**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true }),
    });
  });

  await page.route('**/api/sync', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ syncLog: [], serverTime: Date.now() }),
      });
    } else {
      const payload = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          processed: Array.isArray(payload?.actions) ? payload.actions.length : 0,
        }),
      });
    }
  });
}
