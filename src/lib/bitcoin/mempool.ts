/**
 * Bitcoin signet chain reads, via the /api/btc proxy.
 *
 * This is how the app auto-detects an inbound deposit instead of asking the
 * user to paste a txid. Manual entry still exists as a fallback, because this
 * depends on a third party we do not control.
 */

export interface MempoolUtxo {
  txid: string;
  vout: number;
  value: number;
  status: {
    confirmed: boolean;
    block_height?: number;
    block_time?: number;
  };
}

/** A deposit candidate: one output of one transaction paying the deposit address. */
export interface DepositCandidate {
  /** Display-order txid, exactly as mempool.space reports it. */
  txid: string;
  vout: number;
  amountSats: bigint;
  confirmations: number;
  confirmed: boolean;
  blockTimeMs: number | null;
}

async function get(path: string): Promise<unknown> {
  const response = await fetch(`/api/btc/${path}`, { headers: { Accept: 'application/json' } });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Bitcoin API returned ${response.status}`);
  }
  return response.json();
}

export async function fetchTipHeight(): Promise<number> {
  const value = await get('blocks/tip/height');
  if (typeof value !== 'number') throw new Error('Malformed tip height response');
  return value;
}

export interface TxConfirmations {
  confirmed: boolean;
  confirmations: number;
  blockTimeMs: number | null;
}

/**
 * Confirmation count for a single transaction.
 *
 * The deposit-address watcher cannot serve this: once a deposit is recorded the
 * progress card follows one specific txid, and the watcher is scoped to whatever
 * is currently unspent at the address. Without this the progress timeline has no
 * idea how far along Bitcoin actually is — which is exactly the state that makes
 * a working deposit look stuck.
 */
export async function fetchTxConfirmations(txid: string): Promise<TxConfirmations> {
  const clean = txid.replace(/^0x/, '');
  const [status, tip] = await Promise.all([
    get(`tx/${clean}/status`) as Promise<{
      confirmed: boolean;
      block_height?: number;
      block_time?: number;
    }>,
    fetchTipHeight(),
  ]);

  const height = status.block_height;
  return {
    confirmed: Boolean(status.confirmed),
    // A transaction in the tip block has 1 confirmation, not 0.
    confirmations:
      status.confirmed && typeof height === 'number' ? Math.max(0, tip - height + 1) : 0,
    blockTimeMs: status.block_time ? status.block_time * 1000 : null,
  };
}

export async function fetchAddressUtxos(address: string): Promise<MempoolUtxo[]> {
  const value = await get(`address/${address}/utxo`);
  if (!Array.isArray(value)) throw new Error('Malformed UTXO response');
  return value as MempoolUtxo[];
}

/**
 * Every output paying `address`, annotated with a confirmation count.
 *
 * Confirmations are derived from the chain tip rather than read directly,
 * because mempool.space reports block height on the UTXO but not a count. A
 * transaction in a block at the tip has 1 confirmation, not 0.
 */
export async function fetchDepositCandidates(address: string): Promise<DepositCandidate[]> {
  const [utxos, tip] = await Promise.all([fetchAddressUtxos(address), fetchTipHeight()]);

  return utxos
    .map((utxo): DepositCandidate => {
      const height = utxo.status.block_height;
      const confirmations =
        utxo.status.confirmed && typeof height === 'number' ? Math.max(0, tip - height + 1) : 0;
      return {
        txid: utxo.txid,
        vout: utxo.vout,
        amountSats: BigInt(utxo.value),
        confirmations,
        confirmed: utxo.status.confirmed,
        blockTimeMs: utxo.status.block_time ? utxo.status.block_time * 1000 : null,
      };
    })
    .sort((a, b) => {
      // Unconfirmed first (they are the ones the user is watching), then newest.
      if (a.confirmations !== b.confirmations) return a.confirmations - b.confirmations;
      return (b.blockTimeMs ?? 0) - (a.blockTimeMs ?? 0);
    });
}

/**
 * Group candidates by transaction. A single funding transaction can pay the
 * deposit address on several outputs, and the SDK batches those into one PTB,
 * so the UI submits them together rather than one at a time.
 */
export function groupByTxid(candidates: DepositCandidate[]): Map<string, DepositCandidate[]> {
  const groups = new Map<string, DepositCandidate[]>();
  for (const candidate of candidates) {
    const existing = groups.get(candidate.txid);
    if (existing) existing.push(candidate);
    else groups.set(candidate.txid, [candidate]);
  }
  return groups;
}
