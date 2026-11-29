import { deviceRepo, auditRepo } from '../repositories';
import { SecurityAuth } from '../security/auth';
import { DeviceEntity } from '@updatepilot/shared';
import { isSupabaseConfigured } from '@/lib/supabase/admin';

export class DeviceService {
  async listDevices(userId: string): Promise<DeviceEntity[]> {
    const all = await deviceRepo.listByUserId(userId);
    const now = Date.now();
    const offlineThresholdMs = 90 * 1000;

    return all
      // Filter out expired/unclaimed placeholder rows created when opening pairing modal without completing pairing
      .filter((d) => {
        if (d.deviceName === 'Pending Pairing...' && d.status === 'OFFLINE') {
          const exp = (d as unknown as { pairingCodeExpiresAt?: string }).pairingCodeExpiresAt;
          if (exp && new Date(exp).getTime() <= now) {
            return false;
          }
        }
        return true;
      })
      // Reflect accurate real-time OFFLINE state when a remote agent stops sending heartbeats
      .map((d) => {
        if (
          d.status === 'ONLINE' &&
          !d.agentVersion?.includes('Local Engine') &&
          !d.id.startsWith('dev_local_') &&
          d.lastSeenAt
        ) {
          const ageMs = now - new Date(d.lastSeenAt).getTime();
          if (Number.isFinite(ageMs) && ageMs > offlineThresholdMs) {
            return { ...d, status: 'OFFLINE' as const };
          }
        }
        return d;
      });
  }

  async assertDeviceOwnership(deviceId: string, userId: string): Promise<DeviceEntity> {
    const device = await deviceRepo.findById(deviceId);
    if (!device) {
      throw new Error('Device not found');
    }
    if (device.userId !== userId) {
      throw new Error('Forbidden: Access denied to device resources.');
    }
    return device;
  }

  async generatePairingCode(userId: string): Promise<{ deviceId: string; pairingCode: string; expiresAt: string }> {
    const code = SecurityAuth.generatePairingCode();
    const ttlMinutes = parseInt(process.env.PAIRING_CODE_TTL_MINUTES || '10', 10) || 10;
    const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

    const pendingDevice = await deviceRepo.create({
      userId,
      deviceName: 'Pending Pairing...',
      osVersion: 'Unknown',
      agentVersion: 'Unknown',
      status: 'OFFLINE',
      lastSeenAt: new Date().toISOString(),
    });

    await deviceRepo.setPairingCode(pendingDevice.id, code, expiresAt);

    await auditRepo.record({
      userId,
      deviceId: pendingDevice.id,
      eventType: 'AGENT_PAIRED',
      action: 'Generated agent pairing code',
      target: code,
      metadata: { expiresAt: expiresAt.toISOString() },
    });

    return { deviceId: pendingDevice.id, pairingCode: code, expiresAt: expiresAt.toISOString() };
  }

  async pairDevice(payload: {
    pairingCode: string;
    deviceName: string;
    osVersion: string;
    osBuild?: string;
    agentVersion: string;
  }): Promise<{ deviceId: string; token: string; pollingIntervalSec: number }> {
    const device = await deviceRepo.findByPairingCode(payload.pairingCode);
    if (!device) {
      throw new Error('Invalid or expired pairing code.');
    }

    const { token, hash, salt } = SecurityAuth.generateAgentToken();
    await deviceRepo.createCredential(device.id, hash, salt);

    await deviceRepo.update(device.id, {
      deviceName: payload.deviceName,
      osVersion: payload.osVersion,
      osBuild: payload.osBuild,
      agentVersion: payload.agentVersion,
      status: 'ONLINE',
      lastSeenAt: new Date().toISOString(),
    });

    await deviceRepo.setPairingCode(device.id, '', new Date(0));

    await auditRepo.record({
      userId: device.userId,
      deviceId: device.id,
      eventType: 'AGENT_PAIRED',
      action: 'Agent paired successfully',
      target: payload.deviceName,
      metadata: { osVersion: payload.osVersion, agentVersion: payload.agentVersion },
    });

    const pollSec = parseInt(process.env.NEXT_PUBLIC_AGENT_POLL_INTERVAL || '15', 10) || 15;
    return {
      deviceId: device.id,
      token,
      pollingIntervalSec: pollSec,
    };
  }

  async verifyAgentToken(token: string): Promise<string> {
    const cred = await deviceRepo.findCredentialByToken(token);
    if (cred?.isRevoked) {
      const err = new Error('Unauthorized: Agent token has been revoked by administrator.') as Error & { code?: string };
      err.code = 'TOKEN_REVOKED';
      throw err;
    }
    if (!cred) {
      const isEphemeralCloud =
        Boolean(process.env.VERCEL) && !isSupabaseConfigured() && !process.env.DATABASE_URL;
      const err = new Error(
        isEphemeralCloud
          ? 'Unauthorized: Cloud server is running in ephemeral-memory mode without a database (Supabase/DATABASE_URL), so agent credentials do not persist across serverless containers.'
          : 'Unauthorized: Agent token invalid or revoked.'
      ) as Error & { code?: string };
      err.code = isEphemeralCloud ? 'EPHEMERAL_SESSION_LOST' : 'UNAUTHORIZED';
      throw err;
    }
    return cred.deviceId;
  }

  async handleHeartbeat(
    token: string,
    payload: { osVersion?: string; agentVersion?: string; status?: 'ONLINE' | 'OFFLINE' }
  ): Promise<{ acknowledged: boolean }> {
    const deviceId = await this.verifyAgentToken(token);
    await deviceRepo.update(deviceId, {
      status: payload.status || 'ONLINE',
      lastSeenAt: new Date().toISOString(),
      ...(payload.osVersion ? { osVersion: payload.osVersion } : {}),
      ...(payload.agentVersion ? { agentVersion: payload.agentVersion } : {}),
    });
    return { acknowledged: true };
  }

  async revokeDevice(deviceId: string, userId: string): Promise<void> {
    const device = await this.assertDeviceOwnership(deviceId, userId);
    await deviceRepo.revoke(deviceId);

    await auditRepo.record({
      userId,
      deviceId,
      eventType: 'AGENT_REVOKED',
      action: 'Revoked agent authentication token',
      target: device.deviceName,
    });
  }
}

export const deviceService = new DeviceService();
