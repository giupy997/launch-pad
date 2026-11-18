"use client";

import { useCallback, useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { litvmTestnet } from "@/lib/config";
import { LITEFORGE_EXPLORER, LITEFORGE_RPC } from "@/lib/points/endpoints";

/** A wallet that added LitVM Liteforge before 2026-11-10 still carries the
 *  endpoint Caldera retired that day: the site reads from the new one and
 *  every page works, but a transaction is sent by the wallet through its own
 *  RPC and dies there ("Failed to fetch", a 404 from the old host). The
 *  wallet's RPC cannot be read, so it is tried: eth_blockNumber through the
 *  wallet's provider against the chain's own head. A wallet that does not
 *  answer, or answers thousands of blocks behind, gets this notice, with the
 *  button that asks it to take the new endpoint (wallet_addEthereumChain on
 *  a chain it has prompts to update it) and the URL to paste by hand. */
const PROBE_MS = 45_000;
const BEHIND = 5_000n; // blocks: a wallet's node further behind than this is not the chain's node of today

type Probe = "unknown" | "fresh" | "stale";

export function WalletRpcNotice() {
  const { connector, chainId, isConnected } = useAccount();
  const onLiteforge = isConnected && chainId === litvmTestnet.id;
  const [probe, setProbe] = useState<Probe>("unknown");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const run = useCallback(async () => {
    if (!connector) return;
    try {
      const provider = (await connector.getProvider()) as { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> };
      const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 8_000));
      const [walletHead, chainHead] = await Promise.all([
        Promise.race([provider.request({ method: "eth_blockNumber" }), timeout]).then((h) => BigInt(h as string)),
        fetch(LITEFORGE_RPC, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
        })
          .then((r) => r.json())
          .then((j) => BigInt((j as { result: string }).result)),
      ]);
      setProbe(chainHead > walletHead && chainHead - walletHead > BEHIND ? "stale" : "fresh");
    } catch {
      setProbe("stale");
    }
  }, [connector]);

  useEffect(() => {
    if (!onLiteforge) {
      setProbe("unknown");
      return;
    }
    void run();
    const t = setInterval(() => void run(), PROBE_MS);
    return () => clearInterval(t);
  }, [onLiteforge, run]);

  if (!onLiteforge || probe !== "stale") return null;

  async function update() {
    if (!connector) return;
    setBusy(true);
    setNote(null);
    try {
      const provider = (await connector.getProvider()) as { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> };
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: `0x${litvmTestnet.id.toString(16)}`,
            chainName: litvmTestnet.name,
            nativeCurrency: litvmTestnet.nativeCurrency,
            rpcUrls: [LITEFORGE_RPC],
            blockExplorerUrls: [LITEFORGE_EXPLORER],
          },
        ],
      });
      await run();
      setNote("Asked the wallet to take the new endpoint. If it still fails, set the RPC by hand in the network's settings.");
    } catch {
      setNote("The wallet did not take it: open the network's settings, LitVM Liteforge (chain 4441), and paste the RPC below.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(LITEFORGE_RPC);
      setCopied(true);
      setTimeout(() => setCopied(false), 1_500);
    } catch {
      /* the URL is on screen to select */
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-5 pt-4">
      <div className="card border-amber-300/30 p-4 sm:p-5 space-y-3">
        <p className="text-sm text-zinc-200">
          <span className="text-amber-200">Your wallet still points at Liteforge&apos;s old RPC.</span> LitVM moved the testnet&apos;s
          endpoint on 2026-11-10; the site reads from the new one, but your wallet sends transactions through its own, and they fail
          with &ldquo;Failed to fetch&rdquo;. Update the network&apos;s RPC and they go through.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-primary px-4 py-1.5 text-xs" disabled={busy} onClick={() => void update()}>
            {busy ? "Asking the wallet…" : "Update in the wallet"}
          </button>
          <code className="rounded-md bg-white/[0.06] px-2 py-1 font-mono text-xs text-zinc-300 select-all">{LITEFORGE_RPC}</code>
          <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => void copy()}>
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        {note && <p className="text-xs text-zinc-400">{note}</p>}
      </div>
    </div>
  );
}
