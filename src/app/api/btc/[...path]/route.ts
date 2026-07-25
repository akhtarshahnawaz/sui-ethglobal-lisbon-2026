import { NextRequest } from 'next/server';

/**
 * Proxy for the mempool.space signet API.
 *
 * Two reasons this exists rather than calling mempool.space from the browser:
 *
 *  1. CORS and rate limiting are outside our control, and a bridge that stops
 *     detecting deposits because a third party throttled the user's IP is a bad
 *     failure mode. Proxying means one origin and one budget we can reason about.
 *  2. The SDK's own client.hashi.bitcoin.* helpers need a Bitcoin Core JSON-RPC
 *     endpoint, which a browser cannot reach. This is the browser-side substitute.
 *
 * Read-only: only GET is handled, and the upstream path is allowlisted by shape
 * so this cannot be turned into an open proxy.
 */

const UPSTREAM = process.env.MEMPOOL_API ?? 'https://mempool.space/signet/api';

/** Only the endpoints the deposit watcher actually needs. */
const ALLOWED = [
  /^address\/[a-zA-Z0-9]+\/utxo$/,
  /^address\/[a-zA-Z0-9]+$/,
  /^tx\/[0-9a-fA-F]{64}$/,
  /^tx\/[0-9a-fA-F]{64}\/status$/,
  /^blocks\/tip\/height$/,
];

export async function GET(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  const joined = path.join('/');

  if (!ALLOWED.some((pattern) => pattern.test(joined))) {
    return Response.json({ error: 'Endpoint not allowed' }, { status: 400 });
  }

  try {
    const upstream = await fetch(`${UPSTREAM}/${joined}`, {
      headers: { Accept: 'application/json' },
      // Confirmation counts change on block cadence; a few seconds of cache
      // collapses the polling of many clients without hiding progress.
      next: { revalidate: 5 },
    });

    if (!upstream.ok) {
      return Response.json(
        { error: `Upstream returned ${upstream.status}` },
        { status: upstream.status === 404 ? 404 : 502 },
      );
    }

    const text = await upstream.text();
    // `blocks/tip/height` returns a bare integer, not JSON.
    return new Response(text, {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'Upstream unreachable' },
      { status: 502 },
    );
  }
}
