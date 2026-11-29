import { NextRequest } from 'next/server';
import { SecurityAuth, SessionUser } from './auth';
import { isSupabaseConfigured, getSupabaseAdmin } from '@/lib/supabase/admin';
import { userRepo } from '../repositories';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | undefined | null): boolean {
  return Boolean(value && UUID_REGEX.test(value));
}

export interface ResolvedAuthResult {
  user: SessionUser;
  upgradedFromLegacyId: boolean;
}

/**
 * Resolves the authenticated session user from a request.
 * When Supabase is active and the client still holds a legacy non-UUID session
 * cookie (such as "usr_default_admin" minted before Supabase was configured),
 * this maps the verified session email to its real Supabase profile UUID so
 * database queries and device creation succeed seamlessly.
 */
export async function resolveAuthenticatedUser(
  req: NextRequest
): Promise<ResolvedAuthResult | null> {
  const rawUser = SecurityAuth.getAuthenticatedUser(req);
  if (!rawUser) return null;

  if (!isSupabaseConfigured() || isUuid(rawUser.id)) {
    return { user: rawUser, upgradedFromLegacyId: false };
  }

  const normalizedEmail = rawUser.email.toLowerCase().trim();
  if (!normalizedEmail) return null;

  const existingProfile = await userRepo.findByEmail(normalizedEmail);
  if (existingProfile && isUuid(existingProfile.id)) {
    return {
      user: {
        id: existingProfile.id,
        email: existingProfile.email,
        name: existingProfile.name || rawUser.name,
        role: (existingProfile.role === 'ADMIN' ||
        existingProfile.role === 'OPERATOR' ||
        existingProfile.role === 'VIEWER'
          ? existingProfile.role
          : 'OPERATOR') as SessionUser['role'],
      },
      upgradedFromLegacyId: true,
    };
  }

  // Bootstrap default admin in Supabase Auth + profiles if needed
  if (normalizedEmail === 'admin@updatepilot.local') {
    try {
      const supabaseAdmin = getSupabaseAdmin();
      const defaultPassword = process.env.DEFAULT_ADMIN_PASSWORD || 'Password123!';
      let authUserId: string | null = null;

      const { data: createdAuth } = await supabaseAdmin.auth.admin.createUser({
        email: 'admin@updatepilot.local',
        password: defaultPassword,
        email_confirm: true,
        user_metadata: { name: 'Local Administrator', role: 'ADMIN' },
      });
      authUserId = createdAuth?.user?.id || null;

      if (!authUserId) {
        const { data: listData } = await supabaseAdmin.auth.admin.listUsers({
          page: 1,
          perPage: 100,
        });
        const matchedAuth = listData?.users?.find(
          (u) => u.email?.toLowerCase() === 'admin@updatepilot.local'
        );
        authUserId = matchedAuth?.id || null;
      }

      if (authUserId && isUuid(authUserId)) {
        await userRepo.create({
          id: authUserId,
          email: 'admin@updatepilot.local',
          name: 'Local Administrator',
          passwordHash: '',
          role: 'ADMIN',
        });
        return {
          user: {
            id: authUserId,
            email: 'admin@updatepilot.local',
            name: 'Local Administrator',
            role: 'ADMIN',
          },
          upgradedFromLegacyId: true,
        };
      }
    } catch (err) {
      console.warn('Failed to resolve legacy admin session against Supabase:', err);
    }
  }

  return null;
}

