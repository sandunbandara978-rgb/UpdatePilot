/**
 * Trims whitespace and trailing slashes from an UpdatePilot server base URL.
 */
export function normalizeServerUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

/**
 * Direct endpoint serving the standalone PowerShell Windows agent script.
 */
export function buildAgentInstallUrl(serverUrl: string): string {
  const baseUrl = normalizeServerUrl(serverUrl) || 'http://localhost:3000';
  return `${baseUrl}/api/v1/agent/install`;
}

/**
 * Attachment download endpoint for UpdatePilot-Client.ps1.
 */
export function buildAgentScriptDownloadUrl(serverUrl: string): string {
  const baseUrl = normalizeServerUrl(serverUrl) || 'http://localhost:3000';
  return `${baseUrl}/api/v1/agent/download?format=ps1`;
}

/**
 * Endpoint serving the compiled .exe installer when hosted.
 */
export function buildAgentExeDownloadUrl(serverUrl: string): string {
  const baseUrl = normalizeServerUrl(serverUrl) || 'http://localhost:3000';
  return `${baseUrl}/api/v1/agent/download`;
}

/**
 * Builds the one-line PowerShell command that downloads the agent directly from
 * the active UpdatePilot server, pairs the Windows PC, runs an initial WinGet
 * scan, and starts the continuous agent listener.
 */
export function buildPowerShellPairingCommand(
  serverUrl: string,
  pairingCode?: string | null
): string {
  const baseUrl = normalizeServerUrl(serverUrl) || 'http://localhost:3000';
  const code = pairingCode?.trim() || 'UP-XXXXXX';
  const installUrl = buildAgentInstallUrl(baseUrl);
  return `[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri "${installUrl}" -OutFile "$env:TEMP\\UpdatePilot.ps1"; Unblock-File -Path "$env:TEMP\\UpdatePilot.ps1" -ErrorAction SilentlyContinue; powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\\UpdatePilot.ps1" -Pair ${code} -Server "${baseUrl}" -Scan -Service`;
}

