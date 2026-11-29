import { describe, it, expect, beforeEach } from 'vitest';
import { memoryStore, MemoryDeviceRepository, MemoryApplicationRepository } from '../../apps/web/src/server/repositories/memoryStore';
import { jobService } from '../../apps/web/src/server/services/jobService';
import { deviceService } from '../../apps/web/src/server/services/deviceService';
import { applicationService } from '../../apps/web/src/server/services/applicationService';

describe('Fleet Multi-Computer & Persistence Integrity', () => {
  const deviceRepo = new MemoryDeviceRepository();
  const appRepo = new MemoryApplicationRepository();

  beforeEach(() => {
    // Reset to demo fixture for test consistency
    memoryStore.restoreDemoFixture();
  });

  it('allows adding real multi-computer fleet devices', async () => {
    const pc1 = await deviceRepo.create({
      userId: 'usr_default_admin',
      deviceName: 'WORKSTATION-ALPHA',
      osVersion: 'Windows 11 Pro 23H2 (x64)',
      agentVersion: '1.0.0-pwsh',
      status: 'ONLINE',
      lastSeenAt: new Date().toISOString(),
    });

    const pc2 = await deviceRepo.create({
      userId: 'usr_default_admin',
      deviceName: 'LAPTOP-BETA',
      osVersion: 'Windows 10 Enterprise (x64)',
      agentVersion: '1.0.0-pwsh',
      status: 'ONLINE',
      lastSeenAt: new Date().toISOString(),
    });

    const allDevices = await deviceRepo.listByUserId('usr_default_admin');
    const deviceNames = allDevices.map((d) => d.deviceName);

    expect(deviceNames).toContain('WORKSTATION-ALPHA');
    expect(deviceNames).toContain('LAPTOP-BETA');
  });

  it('correctly filters dashboard metrics by specific computer', async () => {
    const pc = await deviceRepo.create({
      userId: 'usr_default_admin',
      deviceName: 'DEV-MACHINE-01',
      osVersion: 'Windows 11 Pro',
      agentVersion: '1.0.0',
      status: 'ONLINE',
      lastSeenAt: new Date().toISOString(),
    });

    await appRepo.upsertMany(pc.id, [
      {
        name: 'Custom Internal Tool',
        packageId: 'Internal.Tool',
        installedVersion: '1.0.0',
        availableVersion: '2.0.0',
        status: 'UPDATE_AVAILABLE',
      },
    ]);

    // Check filtered metrics for DEV-MACHINE-01
    const metricsForDev = await jobService.getDashboardMetrics(pc.id);
    expect(metricsForDev.totalApplications).toBe(1);
    expect(metricsForDev.updatesAvailable).toBe(1);

    // Check all metrics includes all
    const allMetrics = await jobService.getDashboardMetrics('ALL');
    expect(allMetrics.totalApplications).toBeGreaterThanOrEqual(1);
  });

  it('supports clearing demo fixture when real host data is populated', async () => {
    expect(memoryStore.devices.has('dev_win11_workstation_fixture')).toBe(true);
    const cleared = memoryStore.clearDemoFixture();
    expect(cleared).toBe(true);
    expect(memoryStore.devices.has('dev_win11_workstation_fixture')).toBe(false);

    // Verify fixture apps were also removed
    const apps = Array.from(memoryStore.applications.values());
    const fixtureApps = apps.filter((a) => a.deviceId === 'dev_win11_workstation_fixture');
    expect(fixtureApps.length).toBe(0);
  });

  it('returns specific pending deviceId when generating pairing code and hides expired pending placeholders', async () => {
    const uid = `usr_pending_test_${Date.now()}`;
    const generated = await deviceService.generatePairingCode(uid);
    expect(generated.deviceId).toBeDefined();
    expect(generated.pairingCode).toMatch(/^UP-\d{6}$/);

    // Active pending code is visible until expired
    const activeList = await deviceService.listDevices(uid);
    expect(activeList.some((d) => d.id === generated.deviceId)).toBe(true);

    // Expired pending placeholder is filtered from device listings
    await deviceRepo.setPairingCode(generated.deviceId, generated.pairingCode, new Date(Date.now() - 1000));
    const afterExpiry = await deviceService.listDevices(uid);
    expect(afterExpiry.some((d) => d.id === generated.deviceId)).toBe(false);
  });

  it('sanitizes unsafe/truncated WinGet packageId values during scan submit instead of rejecting the scan', async () => {
    const uid = `usr_scan_sanitize_${Date.now()}`;
    const { pairingCode } = await deviceService.generatePairingCode(uid);
    const { deviceId, token } = await deviceService.pairDevice({
      pairingCode,
      deviceName: 'ANOTHER-PC',
      osVersion: 'Windows 11',
      agentVersion: '1.0.0-pwsh',
    });

    const scanRes = await applicationService.submitScanResults(token, 'initial_scan_1', [
      {
        name: '7-Zip',
        packageId: '7zip.7zip',
        installedVersion: '23.01',
        availableVersion: '24.09',
        source: 'winget',
      },
      {
        name: 'Steam Game',
        packageId: 'Steam App 730',
        installedVersion: '1.0',
        source: 'winget',
      },
    ]);

    expect(scanRes.appsSaved).toBe(2);
    expect(scanRes.updatesCount).toBe(1);

    const saved = await applicationService.listApplications({
      userId: uid,
      deviceId,
      page: 1,
      limit: 20,
      sortBy: 'name',
      sortOrder: 'asc',
    });
    const steamApp = saved.items.find((a) => a.name === 'Steam Game');
    expect(steamApp?.status).toBe('UNSUPPORTED');
    expect(steamApp?.packageId ?? null).toBeNull();
  });

  it('marks remote agents OFFLINE when heartbeat is stale (>90s) and keeps live agents ONLINE', async () => {
    const uid = `usr_realtime_status_${Date.now()}`;
    const { pairingCode } = await deviceService.generatePairingCode(uid);
    const { deviceId } = await deviceService.pairDevice({
      pairingCode,
      deviceName: 'SECOND-PC',
      osVersion: 'Windows 11',
      agentVersion: '1.0.0-pwsh',
    });

    const freshList = await deviceService.listDevices(uid);
    expect(freshList.find((d) => d.id === deviceId)?.status).toBe('ONLINE');

    await deviceRepo.update(deviceId, {
      lastSeenAt: new Date(Date.now() - 120 * 1000).toISOString(),
    });
    const staleList = await deviceService.listDevices(uid);
    expect(staleList.find((d) => d.id === deviceId)?.status).toBe('OFFLINE');
  });
});
