import { describe, it, expect, afterEach } from 'vitest';
import {
  normalizeServerUrl,
  buildAgentInstallUrl,
  buildAgentScriptDownloadUrl,
  buildAgentExeDownloadUrl,
  buildPowerShellPairingCommand,
} from '../../apps/web/src/lib/agentCommand';
import {
  readPowerShellAgentScript,
  resolveInstallerAsset,
} from '../../apps/web/src/server/assets/agentAssets';

describe('agentCommand helpers', () => {
  it('normalizes trailing slashes and whitespace from server URLs', () => {
    expect(normalizeServerUrl('  https://web-sandun2.vercel.app///  ')).toBe(
      'https://web-sandun2.vercel.app'
    );
    expect(buildAgentInstallUrl('https://web-sandun2.vercel.app/')).toBe(
      'https://web-sandun2.vercel.app/api/v1/agent/install'
    );
    expect(buildAgentScriptDownloadUrl('https://web-sandun2.vercel.app/')).toBe(
      'https://web-sandun2.vercel.app/api/v1/agent/download?format=ps1'
    );
    expect(buildAgentExeDownloadUrl('http://localhost:3000/')).toBe(
      'http://localhost:3000/api/v1/agent/download'
    );
  });

  it('builds a direct server-linked PowerShell command for Vercel, LAN, and localhost', () => {
    const cloudCmd = buildPowerShellPairingCommand('https://web-sandun2.vercel.app/', 'UP-123456');
    expect(cloudCmd).toContain('https://web-sandun2.vercel.app/api/v1/agent/install');
    expect(cloudCmd).not.toContain('raw.githubusercontent.com');
    expect(cloudCmd).toContain('Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force');
    expect(cloudCmd).toContain('SecurityProtocolType]::Tls12');
    expect(cloudCmd).toContain('Invoke-WebRequest -UseBasicParsing');
    expect(cloudCmd).toContain('-Pair UP-123456 -Server "https://web-sandun2.vercel.app" -Scan -Service');

    const lanCmd = buildPowerShellPairingCommand('http://192.168.1.50:3000', 'UP-999888');
    expect(lanCmd).toContain('http://192.168.1.50:3000/api/v1/agent/install');
    expect(lanCmd).not.toContain('raw.githubusercontent.com');
    expect(lanCmd).toContain('-Pair UP-999888 -Server "http://192.168.1.50:3000" -Scan -Service');
  });
});

describe('agentAssets resolution', () => {
  const originalInstallerUrl = process.env.INSTALLER_DOWNLOAD_URL;

  afterEach(() => {
    if (originalInstallerUrl === undefined) {
      delete process.env.INSTALLER_DOWNLOAD_URL;
    } else {
      process.env.INSTALLER_DOWNLOAD_URL = originalInstallerUrl;
    }
  });

  it('reads the bundled PowerShell agent script cleanly', () => {
    const script = readPowerShellAgentScript();
    expect(script).not.toBeNull();
    expect(script).toContain('UpdatePilot Standalone Windows Client');
    expect(script).toContain('-Pair');
  });

  it('returns redirect resolution when INSTALLER_DOWNLOAD_URL is configured', () => {
    process.env.INSTALLER_DOWNLOAD_URL = 'https://example.com/UpdatePilot-Setup.exe';
    expect(resolveInstallerAsset()).toEqual({
      type: 'redirect',
      url: 'https://example.com/UpdatePilot-Setup.exe',
    });
  });
});

