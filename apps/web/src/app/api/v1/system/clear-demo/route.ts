import { NextRequest } from 'next/server';
import { jsonSuccess, jsonError } from '@/server/apiResponse';
import { memoryStore } from '@/server/repositories';
import { resolveAuthenticatedUser } from '@/server/security/resolveUser';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const resolved = await resolveAuthenticatedUser(req);
    const user = resolved?.user ?? null;
    if (!user) {
      return jsonError('Authentication required.', 'UNAUTHORIZED', 401);
    }

    const store = memoryStore as { clearDemoFixture?: () => boolean };
    const removed = typeof store.clearDemoFixture === 'function' ? store.clearDemoFixture() : false;
    return jsonSuccess({ cleared: removed, message: 'Demo fixture data removed.' });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonError(msg, 'CLEAR_DEMO_ERROR', 500);
  }
}
