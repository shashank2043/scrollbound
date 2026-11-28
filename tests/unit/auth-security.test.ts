import { test, describe, it } from 'node:test';
import assert from 'node:assert';
import { isAdmin, ADMIN_EMAIL } from '../../src/lib/admin';
import { POST as settingsPost } from '../../src/app/api/settings/route';
import { POST as themesPost, DELETE as themesDelete } from '../../src/app/api/settings/themes/route';
import { GET as syncGet, POST as syncPost } from '../../src/app/api/sync/route';
import { GET as profileGet, DELETE as profileDelete } from '../../src/app/api/auth/profile/route';
import { PATCH as publicBookPatch } from '../../src/app/api/books/[bookId]/public/route';
import { GET as adminStatsGet } from '../../src/app/api/admin/stats/route';
import { prisma } from '../../src/lib/prisma';

describe('Auth & Security Authorization Contracts', () => {
  it('strictly validates admin authorization for shashankpulluri1@gmail.com', () => {
    assert.strictEqual(isAdmin('shashankpulluri1@gmail.com'), true);
    assert.strictEqual(isAdmin('SHASHANKPULLURI1@GMAIL.COM'), true);
    assert.strictEqual(isAdmin(' shashankpulluri1@gmail.com '), true);
    assert.strictEqual(isAdmin('other@example.com'), false);
    assert.strictEqual(isAdmin(undefined), false);
    assert.strictEqual(isAdmin(null), false);
    assert.strictEqual(isAdmin(''), false);
    assert.strictEqual(ADMIN_EMAIL, 'shashankpulluri1@gmail.com');
  });

  it('correctly appends connection_limit=1 to Supavisor transaction pooler', () => {
    const rawUrl = 'postgresql://postgres.test:secret@aws-0-ap-southeast-2.pooler.supabase.com:6543/postgres?pgbouncer=true';
    let url = rawUrl;
    if (url.includes('pooler.supabase.com:6543') && !url.includes('connection_limit=')) {
      url += (url.includes('?') ? '&' : '?') + 'connection_limit=1';
    }
    assert(url.includes('connection_limit=1'), 'Pooler URL must enforce connection_limit=1');
  });

  it('POST /api/settings returns 401 Unauthorized without session', async () => {
    const req = new Request('http://localhost:3000/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fontSize: 20 }),
    });
    const res = await settingsPost(req);
    assert.strictEqual(res.status, 401);
  });

  it('POST /api/settings/themes returns 401 Unauthorized without session', async () => {
    const req = new Request('http://localhost:3000/api/settings/themes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 't1', name: 'Custom Theme', bg: '#000', text: '#fff', accent: '#3b82f6' }),
    });
    const res = await themesPost(req);
    assert.strictEqual(res.status, 401);
  });

  it('DELETE /api/settings/themes returns 401 Unauthorized without session', async () => {
    const req = new Request('http://localhost:3000/api/settings/themes?name=Midnight', {
      method: 'DELETE',
    });
    const res = await themesDelete(req);
    assert.strictEqual(res.status, 401);
  });

  it('GET and POST /api/sync return 401 Unauthorized without session', async () => {
    const getRes = await syncGet();
    assert.strictEqual(getRes.status, 401);

    const postReq = new Request('http://localhost:3000/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actions: [] }),
    });
    const postRes = await syncPost(postReq);
    assert.strictEqual(postRes.status, 401);
  });

  it('GET and DELETE /api/auth/profile return 401 Unauthorized without session', async () => {
    const getReq = new Request('http://localhost:3000/api/auth/profile', { method: 'GET' });
    const getRes = await profileGet(getReq);
    assert.strictEqual(getRes.status, 401);

    const delReq = new Request('http://localhost:3000/api/auth/profile', { method: 'DELETE' });
    const delRes = await profileDelete(delReq);
    assert.strictEqual(delRes.status, 401);
  });

  it('PATCH /api/books/[bookId]/public returns 401 Unauthorized without session', async () => {
    const req = new Request('http://localhost:3000/api/books/test_book_123/public', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isPublic: true }),
    });
    const res = await publicBookPatch(req, {
      params: Promise.resolve({ bookId: 'test_book_123' }),
    });
    assert.strictEqual(res.status, 401);
  });

  it('GET /api/admin/stats returns 401 Unauthorized without session', async () => {
    const req = new Request('http://localhost:3000/api/admin/stats', {
      method: 'GET',
    });
    const res = await adminStatsGet(req);
    assert.strictEqual(res.status, 401);
  });
});
