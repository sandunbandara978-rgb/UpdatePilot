import { NextRequest } from 'next/server';
import { jsonSuccess, jsonError } from '@/server/apiResponse';
import { SecurityAuth } from '@/server/security/auth';
import { resolveAuthenticatedUser } from '@/server/security/resolveUser';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const resolved = await resolveAuthenticatedUser(req);

  if (!resolved) {
    const res = jsonError('Unauthenticated', 'UNAUTHORIZED', 401);
    res.cookies.delete('updatepilot_session');
    return res;
  }

  const res = jsonSuccess({ user: resolved.user });

  // Permanently upgrade legacy non-UUID cookies (e.g. "usr_default_admin") to the real Supabase UUID
  if (resolved.upgradedFromLegacyId) {
    const newSessionToken = SecurityAuth.signSessionToken(resolved.user);
    const isHttps =
      req.nextUrl.protocol === 'https:' ||
      req.headers.get('x-forwarded-proto')?.split(',')[0].trim() === 'https';

    res.cookies.set('updatepilot_session', newSessionToken, {
      path: '/',
      httpOnly: true,
      secure: isHttps,
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 7,
    });
  }

  return res;
}
