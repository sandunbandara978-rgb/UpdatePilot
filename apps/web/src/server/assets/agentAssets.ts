import * as fs from 'fs';
import * as path from 'path';

export type InstallerAssetResolution =
  | { type: 'redirect'; url: string }
  | { type: 'file'; filePath: string };

const INSTALLER_FILENAME = 'UpdatePilot-Agent-Setup-1.0.0-x64.exe';

function getPowerShellScriptCandidates(): string[] {
  const cwd = process.cwd();
  return [
    path.resolve(cwd, 'src', 'server', 'assets', 'UpdatePilot-Client.ps1'),
    path.resolve(cwd, 'apps', 'web', 'src', 'server', 'assets', 'UpdatePilot-Client.ps1'),
    path.resolve(cwd, 'agent', 'UpdatePilot-Client.ps1'),
    path.resolve(cwd, '..', 'agent', 'UpdatePilot-Client.ps1'),
    path.resolve(cwd, '..', '..', 'agent', 'UpdatePilot-Client.ps1'),
  ];
}

function getInstallerExeCandidates(): string[] {
  const cwd = process.cwd();
  return [
    path.resolve(cwd, 'dist', 'installer', INSTALLER_FILENAME),
    path.resolve(cwd, '..', 'dist', 'installer', INSTALLER_FILENAME),
    path.resolve(cwd, '..', '..', 'dist', 'installer', INSTALLER_FILENAME),
  ];
}

/**
 * Resolves and reads the bundled Windows PowerShell agent client script.
 */
export function readPowerShellAgentScript(): string | null {
  for (const candidate of getPowerShellScriptCandidates()) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, 'utf-8');
    }
  }
  return null;
}

/**
 * Resolves the standalone desktop installer executable either from
 * INSTALLER_DOWNLOAD_URL or a local compiled Inno Setup artifact.
 */
export function resolveInstallerAsset(): InstallerAssetResolution | null {
  const externalUrl = process.env.INSTALLER_DOWNLOAD_URL?.trim();
  if (externalUrl) {
    return { type: 'redirect', url: externalUrl };
  }

  for (const candidate of getInstallerExeCandidates()) {
    if (fs.existsSync(candidate)) {
      return { type: 'file', filePath: candidate };
    }
  }

  return null;
}

/**
 * Returns true when the standalone .exe installer is available for download.
 */
export function isInstallerAvailable(): boolean {
  return resolveInstallerAsset() !== null;
}

