/**
 * Shared plumbing for the SatoshiFlow operator scripts.
 *
 * These scripts sign transactions, which the web app never does — the app
 * hands unsigned transactions to a wallet. So this is the one place in the
 * repo that touches a private key, and it only ever reads one from the
 * environment. Nothing here writes a key anywhere, and no script prints one.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';

/**
 * Load `.env.local` into the environment.
 *
 * Next.js does this for the app, but these scripts are plain Node and do not
 * get it for free — so every script after `publish.mjs` reads the ids it needs
 * from an environment that nothing had populated, and fails on the first
 * `requireEnv` with a message that blames the operator for a file they had
 * already filled in correctly.
 *
 * Anything already exported wins, so a one-off override on the command line
 * still works.
 */
function loadEnvLocal(path = '.env.local') {
  let contents;
  try {
    contents = readFileSync(path, 'utf8');
  } catch {
    return;
  }

  for (const line of contents.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim().replace(/^["']|["']$/g, '');
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnvLocal();

export const NETWORK = process.env.SUI_NETWORK ?? 'testnet';
export const FULLNODE = process.env.SUI_FULLNODE_URL ?? 'https://fullnode.testnet.sui.io:443';

export function makeClient(extension) {
  const client = new SuiGrpcClient({ network: NETWORK, baseUrl: FULLNODE });
  return extension ? client.$extend(extension) : client;
}

/**
 * The operator keypair.
 *
 * The Sui tooling hands out a private key in four different shapes depending on
 * where you got it, and only one of them is the bech32 `suiprivkey1…` that
 * `Ed25519Keypair.fromSecretKey` accepts:
 *
 *   - `suiprivkey1…`   `sui keytool export` — the documented form
 *   - base64, 33 bytes  `~/.sui/sui_config/sui.keystore` — flag byte + 32 key bytes
 *   - hex, 32 bytes     what most other chains' tooling would give you
 *   - a mnemonic        what `sui client new-address` prints when it makes the key
 *
 * Handing any of the other three straight to the SDK fails inside bech32 with a
 * message about string case that says nothing about keys, so normalise here and
 * name the actual problem otherwise.
 *
 * Nothing in this function prints, logs, or stores the key material — errors
 * describe the *shape* of what was passed and never its contents.
 */
export function makeKeypair(envVar = 'SUI_SECRET_KEY') {
  const raw = process.env[envVar];
  if (!raw) {
    console.error(
      `Missing ${envVar}.\n` +
        `  Export one with:  sui keytool export --key-identity <address>\n` +
        `  Then:             read -rs ${envVar} && export ${envVar}\n`,
    );
    process.exit(1);
  }

  // A key pasted through a shell or copied out of a file picks up quotes and
  // stray whitespace; none of that is ever part of the key.
  const secret = raw.trim().replace(/^["']|["']$/g, '');

  if (secret.startsWith('suiprivkey1')) return Ed25519Keypair.fromSecretKey(secret);

  const hex = secret.startsWith('0x') ? secret.slice(2) : secret;
  if (/^[0-9a-fA-F]{64}$/.test(hex)) {
    return Ed25519Keypair.fromSecretKey(Uint8Array.from(Buffer.from(hex, 'hex')));
  }

  if (/\s/.test(secret)) {
    const words = secret.split(/\s+/);
    if (words.length === 12 || words.length === 24) {
      try {
        return Ed25519Keypair.deriveKeypair(secret);
      } catch (error) {
        console.error(
          `✗ ${envVar} looks like a ${words.length}-word mnemonic but could not be derived.\n` +
            `  ${error.message}\n`,
        );
        process.exit(1);
      }
    }
  }

  if (/^[A-Za-z0-9+/]+={0,2}$/.test(secret)) {
    const bytes = Uint8Array.from(Buffer.from(secret, 'base64'));

    // The keystore stores a scheme flag ahead of the key: 0x00 ed25519,
    // 0x01 secp256k1, 0x02 secp256r1. The vault's operator must be ed25519,
    // so say which key was handed over rather than failing on a signature later.
    if (bytes.length === 33) {
      if (bytes[0] !== 0x00) {
        const scheme = { 1: 'secp256k1', 2: 'secp256r1' }[bytes[0]] ?? `flag 0x${bytes[0].toString(16)}`;
        console.error(
          `✗ ${envVar} is a ${scheme} key; these scripts sign with ed25519.\n` +
            `  Make an ed25519 address:  sui client new-address ed25519\n`,
        );
        process.exit(1);
      }
      return Ed25519Keypair.fromSecretKey(bytes.slice(1));
    }
    if (bytes.length === 32) return Ed25519Keypair.fromSecretKey(bytes);

    console.error(
      `✗ ${envVar} decoded from base64 to ${bytes.length} bytes; expected 32, or 33 with a scheme flag.\n` +
        `  If you copied it out of a file, check nothing was truncated.\n`,
    );
    process.exit(1);
  }

  console.error(
    `✗ ${envVar} is not a private key in any form these scripts recognise.\n` +
      `  Accepted:  suiprivkey1…  ·  32-byte hex  ·  base64 keystore entry  ·  12/24-word mnemonic\n` +
      `  Got ${secret.length} characters. (Not printing them — it is a secret either way.)\n`,
  );
  process.exit(1);
}

/**
 * Sign, execute, and fail loudly.
 *
 * Returns the digest plus a `created` helper, because almost every script here
 * needs to find "the object of type X this transaction made" and doing it by
 * hand each time is how an id ends up in the wrong environment variable.
 */
export async function send(client, transaction, signer, label = 'transaction') {
  transaction.setSenderIfNotSet(signer.toSuiAddress());

  const result = await client.core.signAndExecuteTransaction({
    transaction,
    signer,
    include: { effects: true, events: true, objectTypes: true },
  });

  // The core client returns a union discriminated on `$kind`, with the payload
  // under a capital-T `Transaction` (or `FailedTransaction`). Reading a
  // lowercase `result.transaction` — which is a *field of* the payload, holding
  // the input data — makes every read here undefined, including the status. A
  // reverted transaction then sails past the check below and prints a tick, so
  // refuse to interpret a shape this does not recognise rather than guessing.
  const outcome = result.Transaction ?? result.FailedTransaction;
  if (!outcome?.digest) {
    console.error(
      `✗ ${label}: unrecognised response from the node (keys: ${Object.keys(result).join(', ')}).\n` +
        `  The transaction may still have executed — check the address on the explorer\n` +
        `  before re-running, or you may do the same thing twice.`,
    );
    process.exit(1);
  }

  const digest = outcome.digest;
  const status = outcome.status;
  if (result.$kind === 'FailedTransaction' || status?.success === false) {
    console.error(`✗ ${label} failed  ${digest}\n  ${JSON.stringify(status?.error ?? status)}`);
    process.exit(1);
  }

  console.log(`  ✓ ${label}  ${digest}`);

  const types = outcome.objectTypes ?? {};
  const changed = outcome.effects?.changedObjects ?? [];

  return {
    digest,
    result,
    /**
     * The package this transaction published, if it published one. A package is
     * not a created object with a type, so `created()` cannot see it.
     */
    packageId() {
      return changed.find((object) => object.outputState === 'PackageWrite')?.objectId;
    },
    /** Every object this transaction created whose type contains `needle`. */
    created(needle) {
      return changed
        .filter((object) => object.idOperation === 'Created')
        .map((object) => ({ objectId: object.objectId, type: types[object.objectId] ?? '' }))
        .filter((object) => object.type.includes(needle));
    },
    /** The single created object matching `needle`, or exit with a clear error. */
    createdOne(needle) {
      const matches = this.created(needle);
      if (matches.length !== 1) {
        console.error(
          `✗ expected exactly one created object matching "${needle}", found ${matches.length}.\n` +
            `  Inspect ${digest} on the explorer and set the id by hand.`,
        );
        process.exit(1);
      }
      return matches[0].objectId;
    },
  };
}

/**
 * The one object of `type` owned by `owner`, or exit saying what was found.
 *
 * Used to pick up capabilities from a publish that landed on chain but whose
 * script did not survive to print them — the caps are still sitting in the
 * operator's account, and re-publishing to recover them would strand the first
 * deployment along with anything already in it.
 */
export async function ownedOne(client, owner, type) {
  const { objects } = await client.core.listOwnedObjects({ owner, type, limit: 50 });
  const matches = objects.filter((object) => !(object instanceof Error));

  if (matches.length !== 1) {
    console.error(
      `✗ expected exactly one ${type} owned by ${owner}, found ${matches.length}.\n` +
        (matches.length === 0
          ? `  Either the package id is wrong, or the cap was transferred away.`
          : `  Pass the id you want by hand.`),
    );
    process.exit(1);
  }
  return matches[0].objectId;
}

/** `--flag value` and `--flag=value`, without pulling in a CLI library. */
export function arg(name, fallback = undefined) {
  const argv = process.argv.slice(2);
  const exact = argv.indexOf(`--${name}`);
  if (exact !== -1 && argv[exact + 1] !== undefined) return argv[exact + 1];
  const inline = argv.find((entry) => entry.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  return fallback;
}

export function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing ${name}. Set it in .env.local (or export it) and re-run.`);
    process.exit(1);
  }
  return value;
}

/** Dollars to the 2-dp fixed point the contract stores. */
export function usdToFixed(dollars) {
  return BigInt(Math.round(Number(dollars) * 100));
}

export function formatUsd(fixed) {
  const value = Number(fixed) / 100;
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * A block of `KEY=value` lines, ready to paste into `.env.local` — and the
 * same ids written to `deployment.<network>.json` so they survive the terminal.
 *
 * Printing was the only record these scripts kept, which meant a deployment
 * existed solely in a scroll buffer. That is not recoverable: a shared object's
 * id cannot be looked up by type, testnet fullnodes no longer serve JSON-RPC or
 * GraphQL, and the gRPC surface has no event query — so ids lost to a closed
 * terminal are lost while the objects themselves stay live on chain forever.
 *
 * Merged rather than overwritten, because the ids arrive across several scripts
 * — but only within one deployment. A republish makes every id from the old
 * package meaningless, and merging across that boundary leaves a file mixing
 * two deployments, which is worse than no file at all: a reader cannot tell
 * which half is live. So a change of package id starts the record over.
 *
 * Gitignored along with the rest of `deployment.*`, since these are per-network
 * facts about a deployment rather than anything to commit.
 */
export function printEnv(entries) {
  console.log('\n─── paste into .env.local ───────────────────────────────────');
  for (const [key, value] of Object.entries(entries)) console.log(`${key}=${value}`);
  console.log('─────────────────────────────────────────────────────────────');

  const path = `deployment.${NETWORK}.json`;
  let existing = {};
  try {
    existing = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    // First write, or a file we cannot parse — either way the new ids win.
  }

  const PACKAGE = 'NEXT_PUBLIC_SATOSHIFLOW_PACKAGE';
  const republished =
    entries[PACKAGE] !== undefined &&
    existing[PACKAGE] !== undefined &&
    existing[PACKAGE] !== entries[PACKAGE];

  const base = republished ? {} : existing;
  const merged = { ...base, ...entries, updatedAt: new Date().toISOString() };
  try {
    writeFileSync(path, `${JSON.stringify(merged, null, 2)}\n`);
    console.log(`also written to ${path}\n`);
  } catch (error) {
    // Never fail a deployment over bookkeeping — the ids are on screen above.
    console.error(`  (could not write ${path}: ${error.message})\n`);
  }
}
