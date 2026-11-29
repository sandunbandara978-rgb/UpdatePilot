'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { Navbar } from '@/components/layout/Navbar';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConnectAgentModal } from '@/components/features/ConnectAgentModal';
import { OverviewCharts } from '@/components/features/OverviewCharts';
import { OutdatedSoftwareHub } from '@/components/features/OutdatedSoftwareHub';
import { useDeviceContext } from '@/components/layout/DeviceContext';
import { DashboardMetrics } from '@updatepilot/shared';
import { formatRelativeTime } from '@/lib/utils';
import {
  Layers,
  ArrowUpCircle,
  CheckCircle2,
  AlertCircle,
  Laptop,
  RefreshCw,
  ShieldCheck,
  Activity,
  Server,
  ArrowRight,
} from 'lucide-react';

export default function DashboardOverviewPage() {
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [isConnectModalOpen, setIsConnectModalOpen] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);

  const {
    devices,
    selectedDeviceId,
    setSelectedDeviceId,
    activeDevice,
    bindThisComputer,
    enableRemoteFleetView,
    supportsLocalWinGet,
    storageMode,
    needsThisComputerPairing,
    isViewingRemoteFallback,
    isLoading: isDeviceLoading,
    refreshDevices,
  } = useDeviceContext();

  const fetchDashboardData = useCallback(async (silent = false) => {
    if (isDeviceLoading) return;
    if (needsThisComputerPairing) {
      setMetrics({
        totalApplications: 0,
        updatesAvailable: 0,
        upToDate: 0,
        unsupported: 0,
        unknown: 0,
        activeDevicesCount: devices.filter((d) => d.status === 'ONLINE').length,
        lastScanTimestamp: null,
        recentActivity: [],
      });
      setIsLoading(false);
      return;
    }

    if (!silent) setIsLoading(true);
    try {
      const url =
        selectedDeviceId && selectedDeviceId !== 'ALL'
          ? `/api/v1/dashboard?deviceId=${selectedDeviceId}`
          : '/api/v1/dashboard';
      const res = await fetch(url, { cache: 'no-store' });
      const data = await res.json();
      if (data.success) {
        setMetrics(data.data);
      }
    } catch (err) {
      console.error('Failed to load dashboard:', err);
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, [selectedDeviceId, isDeviceLoading, needsThisComputerPairing, devices]);

  /**
   * Runs a real-time WinGet dual-scan (winget list + winget upgrade) when running
   * locally on Windows, and refreshes dashboard metrics. On cloud/Linux deployments
   * (e.g. Vercel), detects `supportsLocalWinGet === false` via /api/v1/health so it
   * does not trigger a failing local scan on mount.
   */
  const runLiveScan = useCallback(async (silent = false) => {
    if (!silent) setIsScanning(true);
    if (!silent) setScanMessage(null);
    try {
      const healthRes = await fetch('/api/v1/health');
      const healthData = await healthRes.json();
      const canRunLocalWinGet = !(healthData.success && healthData.data?.supportsLocalWinGet === false);

      if (!canRunLocalWinGet) {
        await refreshDevices();
        await fetchDashboardData();
        if (!silent) {
          setScanMessage(
            'Cloud host cannot run WinGet locally. Pair a Windows Desktop Agent to scan your PC.'
          );
        }
        return;
      }

      const res = await fetch('/api/v1/system/scan-local', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        if (data.data?.deviceId) {
          bindThisComputer(data.data.deviceId);
        }
        if (!silent) {
          setScanMessage(
            `Discovered ${data.data.appsSaved} applications (${data.data.updatesCount} updates pending) on ${data.data.deviceName}.`
          );
        }
      } else if (!data.success && !silent) {
        setScanMessage(data.error?.message || 'Host scan could not be completed.');
      }
      await refreshDevices();
      await fetchDashboardData();
    } catch (err) {
      console.error('Live scan failed:', err);
    } finally {
      if (!silent) setIsScanning(false);
    }
  }, [bindThisComputer, fetchDashboardData, refreshDevices]);

  // On first mount: always run a real-time WinGet scan so the dashboard
  // reflects live installed software and actual available updates — never stale cache.
  useEffect(() => {
    runLiveScan(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-fetch (without full rescan) when selected device changes after first load.
  useEffect(() => {
    fetchDashboardData(false);
  }, [fetchDashboardData]);

  // Real-time background dashboard refresh while tab is visible
  useEffect(() => {
    if (isDeviceLoading || needsThisComputerPairing) return;
    const timer = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        fetchDashboardData(true);
      }
    }, 15000);
    return () => window.clearInterval(timer);
  }, [fetchDashboardData, isDeviceLoading, needsThisComputerPairing]);

  const handleScanNow = async () => {
    setIsScanning(true);
    setScanMessage(null);
    try {
      if (!supportsLocalWinGet) {
        if (needsThisComputerPairing) {
          setScanMessage('Pair this Windows PC first to scan and view its own software.');
          setIsConnectModalOpen(true);
          return;
        }

        if (selectedDeviceId !== 'ALL' && activeDevice) {
          await fetch(`/api/v1/devices/${selectedDeviceId}/scans`, { method: 'POST' });
          setScanMessage(`Scan job queued for ${activeDevice.deviceName}. Ensure the Windows Agent service is running on that PC.`);
          await refreshDevices();
          await fetchDashboardData();
          return;
        }

        const onlineHosts = devices.filter((d) => d.status === 'ONLINE');
        if (onlineHosts.length > 0) {
          await Promise.all(
            onlineHosts.map((d) => fetch(`/api/v1/devices/${d.id}/scans`, { method: 'POST' }))
          );
          setScanMessage(`Queued discovery scan jobs on ${onlineHosts.length} connected Windows host(s).`);
          await refreshDevices();
          await fetchDashboardData();
          return;
        }

        setScanMessage('No Windows host is connected yet. Pair a Windows Desktop Agent to scan installed software.');
        setIsConnectModalOpen(true);
        return;
      }

      // Local Windows host (or All): run real-time dual winget scan
      if (
        selectedDeviceId === 'ALL' ||
        selectedDeviceId.startsWith('dev_local_') ||
        !activeDevice ||
        activeDevice.agentVersion?.includes('Local Engine') ||
        activeDevice.deviceName.includes('(This PC)')
      ) {
        await runLiveScan(false);
        return; // runLiveScan manages isScanning itself
      } else {
        // Remote device — dispatch scan job to the agent
        await fetch(`/api/v1/devices/${selectedDeviceId}/scans`, { method: 'POST' });
        setScanMessage(`Scan job dispatched to ${activeDevice?.deviceName}.`);
        await refreshDevices();
        await fetchDashboardData();
      }
    } catch (err) {
      console.error('Scan failed:', err);
    } finally {
      setIsScanning(false);
    }
  };


  return (
    <div>
      <Navbar
        onScanClick={handleScanNow}
        onConnectAgentClick={() => setIsConnectModalOpen(true)}
        isScanning={isScanning}
      />

      <div className="p-6 sm:p-8 max-w-7xl mx-auto space-y-6">
        {scanMessage && (
          <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
            <span>{scanMessage}</span>
          </div>
        )}

        {!supportsLocalWinGet && !isLoading && isViewingRemoteFallback && (
          <div className="p-3.5 rounded-xl bg-brand-500/10 border border-brand-500/25 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-foreground">
              <Laptop className="h-4 w-4 text-brand-500 flex-shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <span className="font-bold block">
                  Viewing {activeDevice ? activeDevice.deviceName : `Fleet (${devices.length} Hosts)`} — Connect This PC to Show Its Own Real-Time Updates
                </span>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Opened UpdatePilot on another Windows computer? Pair this computer to automatically identify it and stream its own live WinGet software &amp; updates here.
                </p>
              </div>
            </div>
            <Button
              variant="primary"
              size="sm"
              onClick={() => setIsConnectModalOpen(true)}
              className="gap-1.5 text-xs shrink-0"
            >
              <Laptop className="h-3.5 w-3.5" />
              <span>Connect This Computer</span>
            </Button>
          </div>
        )}

        {!supportsLocalWinGet && !isLoading && (needsThisComputerPairing || devices.length === 0 || (metrics?.totalApplications ?? 0) === 0) && (
          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-amber-800 dark:text-amber-300">
              <AlertCircle className="h-4 w-4 text-amber-500 flex-shrink-0 mt-0.5" />
              <div className="space-y-1">
                <span className="font-bold block">
                  {needsThisComputerPairing && devices.length > 0
                    ? 'This Computer Is Not Paired Yet — Pair to Show This PC\'s Own Software'
                    : 'Cloud Dashboard Active — Waiting for Windows Agent Scan'}
                </span>
                <p className="text-[11px] leading-relaxed">
                  {needsThisComputerPairing && devices.length > 0
                    ? `Other host(s) (${devices.map((d) => d.deviceName).join(', ')}) are already registered in this account, so UpdatePilot isolated them to avoid showing another computer's software here. Pair this computer to see and update its own installed software.`
                    : 'This server runs in the cloud (Linux/Vercel) and cannot scan your local Windows WinGet packages directly. Pair and run the UpdatePilot Windows Agent on your Windows PC to view real installed software and pending updates here.'}
                  {storageMode === 'ephemeral-memory' &&
                    ' Also ensure your Supabase or PostgreSQL environment variables are configured in Vercel so device inventory persists across requests.'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {needsThisComputerPairing && devices.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => enableRemoteFleetView('ALL')}
                  className="gap-1.5 text-xs"
                >
                  <Server className="h-3.5 w-3.5" />
                  <span>View Fleet ({devices.length})</span>
                </Button>
              )}
              <Button
                variant="primary"
                size="sm"
                onClick={() => setIsConnectModalOpen(true)}
                className="gap-1.5 text-xs"
              >
                <Laptop className="h-3.5 w-3.5" />
                <span>Pair This Computer</span>
              </Button>
            </div>
          </div>
        )}

        {/* Page Title & Status */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
              {activeDevice ? activeDevice.deviceName : 'Fleet Overview Dashboard'}
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              {activeDevice
                ? `Live software intelligence and package security for ${activeDevice.deviceName}.`
                : `Live software intelligence across all ${devices.length} registered Windows hosts in your fleet.`}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/devices">
              <Button variant="outline" size="sm" className="gap-2">
                <Server className="h-4 w-4 text-brand-500" />
                <span>Manage Fleet ({devices.length})</span>
              </Button>
            </Link>
            <Button
              variant="primary"
              size="sm"
              onClick={handleScanNow}
              isLoading={isScanning}
              className="gap-2"
            >
              <RefreshCw className="h-4 w-4" />
              <span>{isScanning ? 'Inspecting WinGet...' : 'Run Discovery'}</span>
            </Button>
          </div>
        </div>

        {/* 4 Primary Metric Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className="hover:border-brand-500/40 transition-colors">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Total Software
              </CardTitle>
              <Layers className="h-4 w-4 text-brand-500" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-black tracking-tight text-foreground">
                {isLoading ? '—' : metrics?.totalApplications ?? 0}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">
                Discovered on {activeDevice ? activeDevice.deviceName : 'all fleet hosts'}
              </p>
            </CardContent>
          </Card>

          <Card className="hover:border-blue-500/40 transition-colors">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Updates Available
              </CardTitle>
              <ArrowUpCircle className="h-4 w-4 text-blue-500" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-black tracking-tight text-blue-600 dark:text-blue-400">
                {isLoading ? '—' : metrics?.updatesAvailable ?? 0}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">
                Verified upstream releases pending
              </p>
            </CardContent>
          </Card>

          <Card className="hover:border-emerald-500/40 transition-colors">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Up to Date
              </CardTitle>
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-black tracking-tight text-emerald-600 dark:text-emerald-400">
                {isLoading ? '—' : metrics?.upToDate ?? 0}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">
                {(metrics?.totalApplications ?? 0) === 0
                  ? 'No applications scanned yet'
                  : 'Matching verified latest versions'}
              </p>
            </CardContent>
          </Card>

          <Card className="hover:border-amber-500/40 transition-colors">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Active Hosts
              </CardTitle>
              <Laptop className="h-4 w-4 text-amber-500" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-black tracking-tight text-amber-600 dark:text-amber-400">
                {isLoading ? '—' : metrics?.activeDevicesCount ?? devices.filter((d) => d.status === 'ONLINE').length}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">
                Windows machines connected
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Outdated Applications & Updates Pending Hub */}
        <OutdatedSoftwareHub
          devices={devices}
          selectedDeviceId={selectedDeviceId}
          onDeviceChange={setSelectedDeviceId}
          totalApplications={metrics?.totalApplications}
          supportsLocalWinGet={supportsLocalWinGet}
          storageMode={storageMode}
          onConnectAgentClick={() => setIsConnectModalOpen(true)}
          onRunDiscoveryClick={handleScanNow}
          onUpdated={async () => {
            await refreshDevices();
            await fetchDashboardData();
          }}
        />

        {/* Fleet Computers Quick Overview */}
        {devices.length > 0 && (
          <Card className="p-4 bg-card/60 border-border/80">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2">
                <Laptop className="h-4 w-4 text-brand-500" />
                <span className="font-bold text-sm text-foreground">Registered Windows Computers</span>
                <span className="text-xs text-muted-foreground">({devices.length})</span>
              </div>
              <Link href="/devices" className="text-xs text-brand-600 hover:underline flex items-center gap-1">
                <span>View Full Fleet Management</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {devices.map((dev) => (
                <div
                  key={dev.id}
                  className="p-3 rounded-xl border border-border/60 bg-muted/20 flex items-center justify-between gap-3"
                >
                  <div className="space-y-0.5 truncate">
                    <span className="font-semibold text-xs text-foreground block truncate" title={dev.deviceName}>
                      {dev.deviceName}
                    </span>
                    <span className="text-[11px] text-muted-foreground block truncate">
                      {dev.osVersion || 'Windows 11'}
                    </span>
                  </div>
                  <span
                    className={`h-2.5 w-2.5 rounded-full flex-shrink-0 ${dev.status === 'ONLINE' ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                      }`}
                    title={dev.status}
                  />
                </div>
              ))}
            </div>
          </Card>
        )}

        {/* Visual Analytics & Distribution Charts */}
        <OverviewCharts metrics={metrics} isLoading={isLoading} />

        {/* Operational Activity Stream */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle>Recent Activity</CardTitle>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Real-time log of scans, update operations, and host verifications.
                  </p>
                </div>
                <Activity className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent className="p-0">
                {isLoading ? (
                  <div className="p-8 text-center text-xs text-muted-foreground">Loading activity...</div>
                ) : !metrics?.recentActivity || metrics.recentActivity.length === 0 ? (
                  <div className="p-8 text-center text-xs text-muted-foreground">
                    No recent update operations recorded yet. Click &quot;Run Discovery&quot; above to scan installed software.
                  </div>
                ) : (
                  <div className="divide-y divide-border/60">
                    {metrics.recentActivity.map((act) => (
                      <div key={act.id} className="p-4 flex items-center justify-between gap-4 hover:bg-muted/30 transition-colors">
                        <div className="flex items-center gap-3">
                          <div className="h-8 w-8 rounded-lg bg-muted flex items-center justify-center text-muted-foreground">
                            {act.type === 'SCAN' ? <RefreshCw className="h-4 w-4" /> : <ArrowUpCircle className="h-4 w-4 text-brand-500" />}
                          </div>
                          <div>
                            <span className="text-sm font-semibold text-foreground block">{act.title}</span>
                            {act.details && (
                              <span className="text-xs text-muted-foreground block line-clamp-1">{act.details}</span>
                            )}
                          </div>
                        </div>
                        <div className="text-right flex flex-col items-end gap-1">
                          <Badge status={act.status} />
                          <span className="text-[11px] text-muted-foreground">{formatRelativeTime(act.timestamp)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Security & Health Card */}
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-brand-500" />
                  <span>Update Safety Rules</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs leading-relaxed text-muted-foreground">
                <div className="p-3 rounded-xl bg-card border border-border/60">
                  <span className="font-semibold text-foreground block mb-1">Explicit User Approval</span>
                  No software package is ever installed silently or automatically. Every update requires explicit user confirmation.
                </div>
                <div className="p-3 rounded-xl bg-card border border-border/60">
                  <span className="font-semibold text-foreground block mb-1">Cryptographic Signatures</span>
                  WinGet cryptographic hash and publisher signature checks are strictly enforced before running any installer.
                </div>
                <div className="p-3 rounded-xl bg-card border border-border/60">
                  <span className="font-semibold text-foreground block mb-1">Post-Update Verification</span>
                  The local agent independently rescans the host to verify the version actually changed before marking success.
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>

      <ConnectAgentModal
        isOpen={isConnectModalOpen}
        onClose={() => setIsConnectModalOpen(false)}
        onPairedSuccess={async () => {
          await refreshDevices();
          await fetchDashboardData();
        }}
      />
    </div>
  );
}
