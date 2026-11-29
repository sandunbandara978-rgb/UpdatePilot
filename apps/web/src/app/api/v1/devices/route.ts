import { NextRequest } from 'next/server';
import { jsonSuccess, jsonError } from '@/server/apiResponse';
import { deviceService } from '@/server/services/deviceService';
import { resolveAuthenticatedUser } from '@/server/security/resolveUser';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const resolved = await resolveAuthenticatedUser(req);
    const user = resolved?.user ?? null;
    if (!user) {
      return jsonError('Authentication required.', 'UNAUTHORIZED', 401);
    }

    const devices = await deviceService.listDevices(user.id);
    return jsonSuccess({ devices });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonError(msg, 'DEVICES_ERROR', 500);
  }
}
