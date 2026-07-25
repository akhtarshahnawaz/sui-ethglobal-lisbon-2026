import { SuiGrpcClient } from '@mysten/sui/grpc';
import { hashi } from '@mysten/hashi';
import { SUI_FULLNODE_URL, SUI_NETWORK } from '@/lib/config';

/**
 * The one Sui client.
 *
 * Architecture note, because this looks redundant next to dapp-kit and is not:
 *
 * `@mysten/dapp-kit`'s SuiClientProvider is typed to `SuiJsonRpcClient` and
 * cannot accept a `SuiGrpcClient`. The Hashi SDK, meanwhile, is an extension of
 * `SuiGrpcClient` via `$extend`. The two cannot be unified into one instance.
 *
 * So the responsibilities are split:
 *
 *   dapp-kit  -> wallet discovery, connection, account state, and signing
 *   this file -> every read, and every transaction we build
 *
 * Signing crosses the boundary through the `execute` callback that
 * `useSignAndExecuteTransaction` accepts: dapp-kit gets the signature from the
 * wallet, then hands us `{ bytes, signature }` and we submit through this
 * client. See src/lib/sui/execute.ts.
 */
export const suiClient = new SuiGrpcClient({
  network: SUI_NETWORK,
  baseUrl: SUI_FULLNODE_URL,
}).$extend(hashi());

export type SatoshiFlowClient = typeof suiClient;
