'use client';

import React, { useState, useEffect, useRef } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useDeviceContext } from '@/components/layout/DeviceContext';
import {
  buildAgentExeDownloadUrl,
  buildAgentInstallUrl,
  buildAgentScriptDownloadUrl,
  buildPowerShellPairingCommand,
} from '@/lib/agentCommand';
import {
  Copy,
  Check,
  ShieldCheck,
  Clock,
  Laptop,
  Network,
  Download,
  Sparkles,
  RefreshCw,
  Server,
  AlertCircle,
} from 'lucide-react';

interface ConnectAgentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPairedSuccess?: () => void;
}

export function ConnectAgentModal({ isOpen, onClose, onPairedSuccess }: ConnectAgentModalProps) {
  const { bindThisComputer, thisComputerDeviceId, setSelectedDeviceId, refreshDevices } =
    useDeviceContext();
  const [activeTab, setActiveTab] = useState<'network' | 'direct'>('direct');
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [serverUrl, setServerUrl] = useState('http://localhost:3000');
  const [lanIps, setLanIps] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [localScanLoading, setLocalScanLoading] = useState(false);
  const [supportsLocalWinGet, setSupportsLocalWinGet] = useState(true);
  const [isCloudHosted, setIsCloudHosted] = useState(false);
  const [installerAvailable, setInstallerAvailable] = useState(false);
  const [storageMode, setStorageMode] = useState<string>('disk');
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const origin = window.location.origin;
      setServerUrl(origin);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
      setPairingCode(null);
      setCodeError(null);
      setIsSuccess(false);
      setSuccessMessage('');
      return;
    }

    if (typeof window !== 'undefined') {
      const origin = window.location.origin;
      setServerUrl((prev) => (prev === 'http://localhost:3000' ? origin : prev));
    }

    let cancelled = false;
    fetch('/api/v1/health', { cache: 'no-store' })
      .then((r) => r.json())
      .then((h) => {
        if (cancelled) return;
        const canLocal = !(h.success && h.data?.supportsLocalWinGet === false);
        setSupportsLocalWinGet(canLocal);
        const cloudMode = Boolean(h.success && h.data?.isCloudHosted);
        setIsCloudHosted(cloudMode);
        setInstallerAvailable(Boolean(h.success && h.data?.installerAvailable));
        if (h.success && h.data?.storageMode) {
          setStorageMode(h.data.storageMode);
        }
        if (!canLocal) {
          setActiveTab('network');
          generateCode();
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCodeError('Unable to reach server health check. Please refresh and try again.');
        }
      });
    return () => {
      cancelled = true;
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const generateCode = async () => {
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
    setIsLoading(true);
    setCodeError(null);
    setIsSuccess(false);
    try {
      const res = await fetch('/api/v1/devices/generate-code', {
        method: 'POST',
        cache: 'no-store',
      });
      const data = await res.json();
      if (res.ok && data.success && data.data?.pairingCode) {
        setPairingCode(data.data.pairingCode);
        if (Array.isArray(data.data.lanIps) && data.data.lanIps.length > 0) {
          setLanIps(data.data.lanIps.filter((ip: string) => !ip.startsWith('169.254.')));
        }
        pollForPairing(data.data.deviceId);
      } else {
        setCodeError(
          data.error?.message ||
          (res.status === 401
            ? 'Session expired. Please sign out and sign back in to generate a pairing code.'
            : `Could not generate pairing code (HTTP ${res.status}).`)
        );
      }
    } catch (err) {
      console.error('Failed to generate code:', err);
      setCodeError('Network error while generating pairing code. Please retry.');
    } finally {
      setIsLoading(false);
    }
  };

  const pollForPairing = (pendingDeviceId?: string) => {
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
    }

    let attempts = 0;
    let pairedWaitingForAppsSince: number | null = null;

    pollIntervalRef.current = setInterval(async () => {
      attempts++;
      if (attempts > 240) {
        if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
        return;
      }

      try {
        const res = await fetch('/api/v1/devices', { cache: 'no-store' });
        if (res.status === 401) {
          if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
          pollIntervalRef.current = null;
          setCodeError('Your login session expired. Please refresh and sign in again.');
          return;
        }
        const data = await res.json();
        if (data.success && Array.isArray(data.data?.devices)) {
          // Strictly wait for the SPECIFIC pendingDeviceId created for this pairing attempt!
          const matched = pendingDeviceId
            ? data.data.devices.find(
              (d: { id: string; status: string; deviceName: string }) =>
                d.id === pendingDeviceId &&
                d.status === 'ONLINE' &&
                !d.deviceName.includes('Pending Pairing')
            )
            : null;

          if (matched) {
            if (!pairedWaitingForAppsSince) {
              pairedWaitingForAppsSince = Date.now();
            }

            // Wait briefly for initial WinGet inventory submission before showing completion
            let appsCount = 0;
            try {
              const dashRes = await fetch(`/api/v1/dashboard?deviceId=${matched.id}`, { cache: 'no-store' });
              const dashData = await dashRes.json();
              appsCount = dashData.data?.totalApplications ?? 0;
            } catch {
              // ignore transient error
            }

            const waitedMs = Date.now() - pairedWaitingForAppsSince;
            if (appsCount > 0 || waitedMs >= 12000) {
              if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
              pollIntervalRef.current = null;
              if (!thisComputerDeviceId) {
                bindThisComputer(matched.id);
              } else {
                setSelectedDeviceId(matched.id);
              }
              await refreshDevices();
              setIsSuccess(true);
              setSuccessMessage(
                appsCount > 0
                  ? `Connected ${matched.deviceName} (${appsCount} applications discovered)!`
                  : `Connected ${matched.deviceName} successfully!`
              );
              if (onPairedSuccess) onPairedSuccess();
            }
          }
        }
      } catch {
        // continue polling
      }
    }, 2500);
  };

  const handleDirectLocalScan = async () => {
    setLocalScanLoading(true);
    try {
      const res = await fetch('/api/v1/system/scan-local', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        if (data.data?.deviceId) {
          bindThisComputer(data.data.deviceId);
        }
        setIsSuccess(true);
        setSuccessMessage(
          `Discovered ${data.data.appsSaved} applications (${data.data.updatesCount} updates available) on ${data.data.deviceName}!`
        );
        if (onPairedSuccess) onPairedSuccess();
      } else {
        alert(data.error?.message || 'Local scan failed. Ensure WinGet is installed.');
      }
    } catch (err) {
      alert('Error running direct local scan: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setLocalScanLoading(false);
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 2000);
  };

  const networkCommand = buildPowerShellPairingCommand(serverUrl, pairingCode);
  const installScriptUrl = buildAgentInstallUrl(serverUrl);
  const scriptDownloadUrl = buildAgentScriptDownloadUrl(serverUrl);
  const exeDownloadUrl = buildAgentExeDownloadUrl(serverUrl);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Connect Windows Computers"
      description="Discover real software inventory on this host or connect other computers across your fleet."
      maxWidth="lg"
    >
      <div className="space-y-6">
        {!isSuccess && (
          <div className="flex border-b border-border/80 text-xs font-semibold">
            {supportsLocalWinGet && (
              <button
                onClick={() => setActiveTab('direct')}
                className={`flex items-center gap-2 pb-3 px-3 border-b-2 transition-all ${activeTab === 'direct'
                  ? 'border-brand-500 text-brand-600 dark:text-brand-400'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
              >
                <Laptop className="h-4 w-4" />
                <span>This Computer (Instant Scan)</span>
              </button>
            )}
            <button
              onClick={() => {
                setActiveTab('network');
                if (!pairingCode) generateCode();
              }}
              className={`flex items-center gap-2 pb-3 px-3 border-b-2 transition-all ${activeTab === 'network'
                ? 'border-brand-500 text-brand-600 dark:text-brand-400'
                : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
            >
              <Network className="h-4 w-4" />
              <span>Connect Any Computer (Fleet)</span>
            </button>
          </div>
        )}

        {/* TAB 1: DIRECT LOCAL SCAN */}
        {activeTab === 'direct' && !isSuccess && (
          <div className="space-y-5 py-2">
            <div className="p-4 rounded-xl bg-brand-500/10 border border-brand-500/20 text-xs space-y-2">
              <div className="flex items-center gap-2 font-bold text-sm text-foreground">
                <Sparkles className="h-4 w-4 text-brand-500" />
                <span>One-Click Real Output Discovery</span>
              </div>
              <p className="text-muted-foreground leading-relaxed">
                UpdatePilot will directly inspect your local Windows machine via Windows Package Manager (WinGet), discover all installed software, compare version manifests against official catalogs, and synchronize with your live computer inventory.
              </p>
            </div>

            <div className="text-center py-4 space-y-4">
              <Button
                variant="primary"
                size="lg"
                onClick={handleDirectLocalScan}
                isLoading={localScanLoading}
                className="gap-2 px-6 shadow-lg shadow-brand-500/20"
              >
                <RefreshCw className="h-4 w-4" />
                <span>Run WinGet Discovery on This Host</span>
              </Button>
              <p className="text-[11px] text-muted-foreground">
                Requires Windows 10/11 with WinGet. No installation needed.
              </p>
            </div>
          </div>
        )}

        {/* TAB 2: NETWORK / FLEET AGENT PAIRING */}
        {activeTab === 'network' && !isSuccess && (
          <div className="space-y-5">
            <div className="space-y-2 p-3.5 rounded-xl bg-muted/40 border border-border/60">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                  <Server className="h-3.5 w-3.5 text-brand-500" />
                  <span>UpdatePilot Server URL (for Remote PCs)</span>
                </label>
                {lanIps.length > 0 && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-brand-500/10 text-brand-600 dark:text-brand-400 font-semibold">
                    Detected LAN IP: {lanIps[0]}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                {isCloudHosted
                  ? 'Any Windows 10/11 PC anywhere can connect directly to this cloud server URL:'
                  : 'Other computers on your Wi-Fi/network connect to this address. Use your machine\u0027s network IP (not "localhost"):'}
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="http://192.168.1.50:3000"
                  className="w-full text-xs font-mono px-3 py-2 rounded-lg border border-border bg-background focus:outline-none focus:ring-1 focus:ring-brand-500"
                />
                {lanIps.length > 0 && serverUrl !== `http://${lanIps[0]}:3000` && (
                  <button
                    type="button"
                    onClick={() => setServerUrl(`http://${lanIps[0]}:3000`)}
                    className="whitespace-nowrap px-2.5 py-2 rounded-lg bg-brand-500/10 hover:bg-brand-500/20 text-brand-600 dark:text-brand-400 text-xs font-semibold transition-all"
                  >
                    Use {lanIps[0]}
                  </button>
                )}
              </div>
            </div>

            {!pairingCode && (
              <div className="text-center py-6 space-y-3">
                {codeError && (
                  <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-xs text-red-600 dark:text-red-400 flex items-center justify-center gap-2 text-left">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{codeError}</span>
                  </div>
                )}
                <Button
                  variant="primary"
                  onClick={generateCode}
                  isLoading={isLoading}
                  className="gap-2"
                >
                  <RefreshCw className="h-4 w-4" />
                  <span>{codeError ? 'Retry Pairing Code' : 'Generate Pairing Code'}</span>
                </Button>
              </div>
            )}

            {pairingCode && codeError && (
              <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-xs text-red-600 dark:text-red-400 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{codeError}</span>
                </div>
                <Button variant="outline" size="sm" onClick={generateCode} className="text-xs shrink-0">
                  Retry
                </Button>
              </div>
            )}

            {pairingCode && (
              <div className="space-y-4">
                {storageMode === 'ephemeral-memory' && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-800 dark:text-amber-300 leading-relaxed">
                    <strong>Vercel Notice (No Database Configured):</strong> This cloud deployment is currently running in <code className="font-mono">ephemeral-memory</code> mode. Pairings live only in temporary server memory until you set <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code>, <code className="font-mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</code>, and <code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code> in Vercel Environment Variables.
                  </div>
                )}

                {/* Pairing Code Banner */}
                <div className="p-4 rounded-2xl bg-brand-500/5 border border-brand-500/20 text-center">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Fleet Pairing Code
                  </span>
                  <div className="text-3xl font-extrabold tracking-widest text-brand-600 dark:text-brand-400 my-1 font-mono">
                    {pairingCode}
                  </div>
                  <div className="flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
                    <Clock className="h-3 w-3" />
                    <span>Valid for 10 minutes</span>
                  </div>
                </div>

                {/* Agent Installer / PowerShell Client Download Card */}
                <div className="p-4 rounded-xl border border-brand-500/30 bg-brand-500/5 flex flex-col sm:flex-row items-center justify-between gap-3">
                  <div>
                    <h5 className="font-bold text-xs text-foreground flex items-center gap-2">
                      <Download className="h-4 w-4 text-brand-500" />
                      <span>
                        {installerAvailable
                          ? 'Windows Desktop Agent Installer (.exe)'
                          : 'Windows PowerShell Agent (UpdatePilot-Client.ps1)'}
                      </span>
                    </h5>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {installerAvailable
                        ? 'Standalone Inno Setup installer bundling a private Node.js runtime and Setup Wizard (26.04 MB).'
                        : 'Zero-dependency Windows 10/11 client script. Run the PowerShell command below or download the script directly.'}
                    </p>
                  </div>
                  <a
                    href={installerAvailable ? exeDownloadUrl : scriptDownloadUrl}
                    download={installerAvailable ? 'UpdatePilot-Agent-Setup-1.0.0-x64.exe' : 'UpdatePilot-Client.ps1'}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-semibold text-xs shadow-md shadow-brand-500/20 transition-all flex-shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{installerAvailable ? 'Download Installer' : 'Download Script (.ps1)'}</span>
                  </a>
                </div>

                {/* Terminal Instructions */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">
                      On any Windows PC, open PowerShell and run:
                    </span>
                    <button
                      onClick={() => copyToClipboard(networkCommand)}
                      className="flex items-center gap-1 text-brand-600 hover:text-brand-700 font-semibold"
                    >
                      {isCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{isCopied ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto border border-slate-800 leading-relaxed select-all">
                    <code>{networkCommand}</code>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
                    <span>Listening for remote computer handshake...</span>
                  </div>
                  <a
                    href={installerAvailable ? scriptDownloadUrl : installScriptUrl}
                    target={installerAvailable ? undefined : '_blank'}
                    rel={installerAvailable ? undefined : 'noopener noreferrer'}
                    download={installerAvailable ? 'UpdatePilot-Client.ps1' : undefined}
                    className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{installerAvailable ? 'Download Script File' : 'Direct Script Link'}</span>
                  </a>
                </div>
              </div>
            )}
          </div>
        )}

        {/* SUCCESS STATE */}
        {isSuccess && (
          <div className="text-center py-6 space-y-4">
            <div className="mx-auto h-12 w-12 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <ShieldCheck className="h-7 w-7" />
            </div>
            <div>
              <h4 className="text-lg font-bold text-foreground">Host Connected with Real Data!</h4>
              <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">
                {successMessage || 'Software inventory and live update manifests have been synchronized.'}
              </p>
            </div>
            <Button onClick={onClose} variant="primary">
              View Discovered Applications
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
