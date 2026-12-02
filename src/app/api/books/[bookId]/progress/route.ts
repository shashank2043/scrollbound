import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/auth';

interface RouteContext {
  params: Promise<{ bookId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { bookId } = await context.params;

    const prog = await prisma.progress.findUnique({
      where: {
        userId_bookId: {
          userId: user.id,
          bookId,
        },
      },
    });

    if (!prog) {
      return NextResponse.json({ progress: null });
    }

    return NextResponse.json({
      progress: {
        bookId: prog.bookId,
        blockId: prog.blockId,
        offset: prog.offset,
        percent: prog.percent,
        updatedAt: prog.updatedAt.getTime(),
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { bookId } = await context.params;

    const targetBook = await prisma.book.findFirst({
      where: {
        id: bookId,
        OR: [{ userId: user.id }, { isPublic: true }],
      },
    });

    if (!targetBook) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 });
    }

    const body = await request.json();
    const blockId = Math.max(0, Math.floor(Number(body.blockId) || 0));
    const offset = Number.isFinite(Number(body.offset)) ? Number(body.offset) : 0;
    const percent = Number.isFinite(Number(body.percent))
      ? Math.min(100, Math.max(0, Number(body.percent)))
      : 0;

    const now = new Date();

    // Sequential upsert + updateMany avoids interactive transaction lock contention on Supavisor (connection_limit=1)
    const prog = await prisma.progress.upsert({
      where: {
        userId_bookId: {
          userId: user.id,
          bookId,
        },
      },
      create: {
        userId: user.id,
        bookId,
        blockId,
        offset,
        percent,
        updatedAt: now,
      },
      update: {
        blockId,
        offset,
        percent,
        updatedAt: now,
      },
    });

    await prisma.book.updateMany({
      where: { id: bookId, userId: user.id },
      data: { lastReadAt: now },
    });

    return NextResponse.json({
      progress: {
        bookId: prog.bookId,
        blockId: prog.blockId,
        offset: prog.offset,
        percent: prog.percent,
        updatedAt: prog.updatedAt.getTime(),
      },
      success: true,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
