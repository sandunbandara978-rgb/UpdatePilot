import { NextRequest } from 'next/server';
import { jsonSuccess, jsonError } from '@/server/apiResponse';
import { jobRepo, auditRepo, deviceRepo } from '@/server/repositories';
import { resolveAuthenticatedUser } from '@/server/security/resolveUser';

export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const resolved = await resolveAuthenticatedUser(req);
    const user = resolved?.user ?? null;
    if (!user) {
      return jsonError('Authentication required to trigger scan.', 'UNAUTHORIZED', 401);
    }

    const deviceId = params.id;
    const device = await deviceRepo.findById(deviceId);
    if (!device) {
      return jsonError('Device not found', 'NOT_FOUND', 404);
    }

    if (device.userId !== user.id) {
      return jsonError('Forbidden: Access denied to device resources.', 'FORBIDDEN', 403);
    }

    const job = await jobRepo.createScanJob(deviceId);

    await auditRepo.record({
      userId: user.id,
      deviceId,
      eventType: 'SCAN_INITIATED',
      action: 'Triggered on-demand inventory scan',
      target: device.deviceName,
      metadata: { scanJobId: job.id },
    });

    return jsonSuccess({ scanJobId: job.id, status: job.status }, 202);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonError(msg, 'SCAN_CREATE_ERROR', 500);
  }
}
