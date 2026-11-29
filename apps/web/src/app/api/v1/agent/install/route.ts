import { NextResponse } from 'next/server';
import { readPowerShellAgentScript } from '@/server/assets/agentAssets';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const scriptContent = readPowerShellAgentScript();

    if (!scriptContent) {
      return new NextResponse('# Error: Client script not found on server.', { status: 404 });
    }

    return new NextResponse(scriptContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': 'attachment; filename="UpdatePilot-Client.ps1"',
        'Cache-Control': 'no-cache',
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return new NextResponse(`# Error: ${msg}`, { status: 500 });
  }
}
