"use client";

import Link from "next/link";
import { useAccount, useBalance, useReadContracts } from "wagmi";
import { launchTokenAbi } from "@/lib/abi";
import { useTokens, valueOf, useExplorer, useAppChain, useNativeSymbol, isQuoteAsset, quoteInfo } from "@/lib/hooks";
import { fmtEth, fmtTokens, fmtUnits, shortAddr } from "@/lib/format";
import { TokenCard } from "@/components/TokenCard";
import { TokenLogo } from "@/components/TokenLogo";
import { CreatorFees } from "@/components/CreatorFees";
import { PointsCard } from "@/components/PointsCard";

export default function ProfilePage() {
  const native = useNativeSymbol();
  const { address: user, isConnected } = useAccount();
  const { tokens } = useTokens();
  const explorer = useExplorer();
  const chainId = useAppChain().id;
  // the app chain's balances, which the page labels with its coin: not the wallet's chain
  const { data: ethBal } = useBalance({ address: user, chainId, query: { enabled: !!user } });

  const { data: balances } = useReadContracts({
    contracts: tokens.map((t) => ({
      address: t.address,
      abi: launchTokenAbi,
      functionName: "balanceOf" as const,
      args: [user ?? "0x0000000000000000000000000000000000000000"] as const,
      chainId,
    })),
    query: { enabled: !!user && tokens.length > 0, refetchInterval: 5_000 },
  });

  if (!isConnected || !user) {
    return (
      <div className="text-center py-20 space-y-4">
      <div
        aria-hidden
        className="fixed inset-0 -z-10 pointer-events-none bg-[url('/art/statue-beam.webp')] bg-cover bg-top opacity-20"
      />

        <h1 className="display text-4xl text-white">Profile</h1>
        <p className="text-zinc-500">Connect your wallet to see your tokens and holdings.</p>
      </div>
    );
  }

  // Pre-markets stay out of "created" (they're platform pair assets), but a
  // wallet that ends up holding one — e.g. from a graduation refund — still
  // sees it under holdings.
  const created = tokens.filter(
    (t) => t.curve.creator.toLowerCase() === user.toLowerCase() && !t.isPreMarket && !isQuoteAsset(chainId, t.address)
  );

  const holdings = tokens
    .map((t, i) => {
      const b = balances?.[i];
      const balance = b?.status === "success" ? (b.result as bigint) : 0n;
      return { token: t, balance };
    })
    .filter((h) => h.balance > 0n)
    .map((h) => ({
      ...h,
      // rough value estimate at spot price (ignores curve impact and fees), in the coin's own quote
      value: valueOf(h.token.curve, h.balance),
      quote: quoteInfo(chainId, h.token.curve.quoteAsset),
    }));

  return (
    <div className="space-y-12">
      <div
        aria-hidden
        className="fixed inset-0 -z-10 pointer-events-none bg-[url('/art/statue-beam.webp')] bg-cover bg-top opacity-20"
      />

      <section className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="display text-4xl text-white">Profile</h1>
          <p className="mt-1 font-mono text-sm text-zinc-400">
            <a href={`${explorer}/address/${user}`} target="_blank" className="underline">
              {shortAddr(user)}
            </a>
          </p>
        </div>
        <div className="flex gap-3 flex-wrap">
          <div className="rounded-xl border border-white/10 px-5 py-3">
            <div className="font-mono text-[10px] tracking-widest uppercase text-zinc-500">
              Balance
            </div>
            <div className="mt-0.5 font-semibold">
              {ethBal ? `${fmtEth(ethBal.value)} ${native}` : "…"}
            </div>
          </div>
          <CreatorFees />
        </div>
      </section>

      <PointsCard address={user} />

      <section>
        <h2 className="font-mono text-sm font-semibold tracking-[0.2em] uppercase mb-4 text-zinc-400">
          Holdings {holdings.length > 0 && <span className="text-zinc-600">({holdings.length})</span>}
        </h2>
        {holdings.length === 0 && (
          <p className="text-zinc-500 text-sm">
            No launchpad tokens yet.{" "}
            <Link href="/" className="underline hover:text-white">
              Explore tokens
            </Link>
          </p>
        )}
        <div className="space-y-2">
          {holdings.map(({ token: t, balance, value, quote }) => (
            <Link
              key={t.address}
              href={`/token/${t.address}`}
              className="flex items-center gap-4 rounded-xl border border-white/10 p-3 hover:border-white transition-colors"
            >
              <TokenLogo uri={t.meta.logoURI} symbol={t.symbol} size={40} />
              <div className="min-w-0 flex-1">
                <div className="font-semibold truncate">
                  {t.name} <span className="font-mono text-xs text-zinc-400">${t.symbol}</span>
                </div>
                <div className="text-xs text-zinc-500">
                  {t.curve.graduated ? "graduated" : "on curve"}
                </div>
              </div>
              <div className="text-right">
                <div className="font-semibold text-sm">{fmtTokens(balance)}</div>
                <div className="text-xs text-zinc-500">≈ {fmtUnits(value, quote.decimals)} {quote.symbol}</div>
              </div>
            </Link>
          ))}
        </div>
      </section>

      <section>
        <h2 className="font-mono text-sm font-semibold tracking-[0.2em] uppercase mb-4 text-zinc-400">
          Created by you {created.length > 0 && <span className="text-zinc-600">({created.length})</span>}
        </h2>
        {created.length === 0 && (
          <p className="text-zinc-500 text-sm">
            You haven&apos;t launched any token.{" "}
            <Link href="/create" className="underline hover:text-white">
              Create one
            </Link>
          </p>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {created.map((t) => (
            <TokenCard key={t.address} token={t} />
          ))}
        </div>
      </section>
    </div>
  );
}
