import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { isOwner } from '@/lib/owner';

export async function GET() {
  try {
    const user = await getCurrentUser();
    return NextResponse.json({
      user: user ? { ...user, isOwner: isOwner(user) } : null,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
