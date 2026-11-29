"use client";

import { useAccount } from "wagmi";
import { useExplorer } from "@/lib/hooks";
import { fmtUnits } from "@/lib/format";
import { mysticName } from "@/lib/names";
import { ago, fmtPoints, useSprint, useSprintWallet } from "@/lib/points/client";
import { useNow } from "@/lib/useNow";
import type { SprintView } from "@/lib/points/types";

/** The Sprint on the points page: a week with a board of its own beside the
 *  season's (lib/points/sprint.ts), from the service's /sprint. Where the
 *  chain is in the window, the rules as announced, the connected wallet's
 *  line and what its day still gives, and the board. Renders nothing on a
 *  chain without a sprint or while the service does not know one. */
export function SprintSection({ chainKey, quoteDecimals, quoteSymbol }: { chainKey: string; quoteDecimals: number; quoteSymbol: string }) {
  const { address } = useAccount();
  const explorer = useExplorer();
  const sprint = useSprint(chainKey);
  const s = sprint.data;
  const mine = useSprintWallet(chainKey, address, !!s);
  const now = useNow(30_000);
  if (!s) return null;

  const last = BigInt(s.last);
  const start = BigInt(s.start);
  const end = BigInt(s.end);
  // a block's hour, counted from the block the service last read and the second it read it,
  // at the chain's usual pace as the service measures it: an estimate, the block is what counts
  const when = (block: bigint) =>
    new Date(((s.updatedAt ?? now) + Number(block - last) * s.blockSeconds) * 1000).toLocaleString(undefined, {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  const r = s.rules;
  const me = mine.data?.row ?? null;
  const today = mine.data?.today ?? null;
  const cap = BigInt(s.capQuote);
  const left = today ? cap - BigInt(today.volume) : 0n;
  const missing = me && !me.ticket ? ticketGap(me, r, quoteDecimals, quoteSymbol) : [];

  return (
    <section className="card relative overflow-hidden p-6 sm:p-8 space-y-6 border-amber-300/20">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {s.state === "upcoming" && <span className="pill border-amber-300/30 text-amber-200">Starts at block {start.toLocaleString("en-US")}</span>}
          {s.state === "running" && (
            <span className="pill border-amber-300/30 text-amber-200">
              Day {s.day} of {s.days}
            </span>
          )}
          {s.state === "ended" && <span className="pill border-amber-300/30 text-amber-200">{s.final ? "Ended · final board" : "Ended · reading the last blocks"}</span>}
        </div>
        <h2 className="display text-3xl sm:text-4xl text-white">{s.name}</h2>
        <p className="font-mono text-[11px] tracking-widest uppercase text-zinc-500">
          {s.days} days · ${r.top.reduce((a, b) => a + b, 0) + r.drawn * r.drawnPrize} in NOTUS · blocks {start.toLocaleString("en-US")} to{" "}
          {end.toLocaleString("en-US")}
        </p>
        <p className="max-w-2xl text-sm leading-relaxed text-zinc-400">
          {s.state === "upcoming" && (
            <>
              A board of its own for one week. Everyone starts from zero at block {start.toLocaleString("en-US")}, about{" "}
              <span className="text-zinc-200">{when(start)}</span> on your clock ({(start - last).toLocaleString("en-US")} blocks to go), and it
              closes at block {end.toLocaleString("en-US")}. Nothing before the start counts.
            </>
          )}
          {s.state === "running" && (
            <>
              Only what happens between block {start.toLocaleString("en-US")} and block {end.toLocaleString("en-US")} counts. It closes about{" "}
              <span className="text-zinc-200">{when(end)}</span> on your clock; a day is {Number(s.dayBlocks).toLocaleString("en-US")} blocks. The
              season&apos;s board below is not touched.
            </>
          )}
          {s.state === "ended" && (
            <>
              It closed at block {end.toLocaleString("en-US")}. The draw uses the hash of block {Number(s.drawBlock).toLocaleString("en-US")}:
              anyone can redo it from the board and that hash.
            </>
          )}
        </p>
      </header>

      <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-zinc-300 marker:text-zinc-600">
        <li>
          <span className="text-white">
            {r.pointsPerQuote} points per {quoteSymbol} traded
          </span>
          , buy or sell, on a coin&apos;s curve or in its pool, on the first {r.dailyQuote} {quoteSymbol} you trade each day: {r.dailyPoints} points
          a day at most.
        </li>
        <li>
          Among the first {r.earlyBuyers} buyers of a coin: double on that coin, inside the same {r.dailyPoints} a day. Creating a coin that
          graduates: {r.graduation} points, once.
        </li>
        <li>Trades on a coin you created, or whose fees you receive, do not count. Referrals do not count here.</li>
        <li>
          <span className="text-white">Prizes:</span> top {r.top.length} get {r.top.map((p) => `$${p}`).join(", ")}; {r.drawn} more wallets are
          drawn, ${r.drawnPrize} each, among those with at least {r.ticketQuote} {quoteSymbol} of counted volume, activity on {r.ticketDays} of
          the {s.days} days and {r.ticketCoins} different coins. Paid in NOTUS on Base to the same address.
        </li>
        <li>Ties go to more days of {r.dailyQuote} {quoteSymbol} traded, then more different coins, then whoever got there first.</li>
      </ul>

      {address && s.state !== "upcoming" && (
        <div className="rounded-xl border border-white/10 p-4 sm:p-5 space-y-3">
          <div className="label">Your event</div>
          {me ? (
            <>
              <div className="flex flex-wrap gap-x-8 gap-y-3">
                <Figure label="Rank" value={`#${me.rank}`} />
                <Figure label="Points" value={fmtPoints(me.points)} />
                <Figure label="Counted volume" value={`${fmtUnits(BigInt(me.volume), quoteDecimals)} ${quoteSymbol}`} />
                <Figure label="Days active" value={`${me.activeDays} of ${s.days}`} />
                <Figure label="Coins" value={String(me.coins)} />
              </div>
              <p className="text-sm text-zinc-400">
                {me.ticket ? (
                  <span className="text-emerald-300">You hold a ticket for the draw.</span>
                ) : (
                  <>For a ticket you still need {missing.join(", ")}.</>
                )}
              </p>
            </>
          ) : (
            <p className="text-sm text-zinc-500">{mine.isPending ? "Reading your line…" : "Nothing yet in this event. Trade a coin you did not create to open your line."}</p>
          )}
          {s.state === "running" && today && (
            <p className="text-sm text-zinc-400">
              Today (day {today.day}):{" "}
              {left > 0n ? (
                <>
                  <span className="text-zinc-200">
                    {fmtUnits(left, quoteDecimals)} {quoteSymbol}
                  </span>{" "}
                  of volume still count, {fmtPoints(today.points)} of {r.dailyPoints} points earned.
                </>
              ) : (
                <>the day&apos;s {r.dailyQuote} {quoteSymbol} are traded. The next day opens every {Number(s.dayBlocks).toLocaleString("en-US")} blocks.</>
              )}
            </p>
          )}
        </div>
      )}

      <div className="space-y-3">
        <div className="flex items-baseline justify-between gap-4">
          <div className="label">
            Event board · {s.wallets.toLocaleString("en-US")} wallets · {s.tickets.toLocaleString("en-US")} tickets
          </div>
          {s.updatedAt && <span className="font-mono text-[10px] tracking-widest uppercase text-zinc-600">updated {ago(s.updatedAt)}</span>}
        </div>
        {s.rows.length === 0 ? (
          <p className="text-sm text-zinc-500">{s.state === "upcoming" ? "The board opens with the first trade after the start block." : "Nobody has traded in this event yet."}</p>
        ) : (
          <div className="overflow-x-auto -mx-6 sm:mx-0">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="font-mono text-[10px] tracking-widest uppercase text-zinc-500">
                  <th className="px-6 sm:px-2 py-2 text-left font-normal">#</th>
                  <th className="px-2 py-2 text-left font-normal">Wallet</th>
                  <th className="px-2 py-2 text-right font-normal">Points</th>
                  <th className="px-2 py-2 text-right font-normal">Volume</th>
                  <th className="px-2 py-2 text-right font-normal">Days</th>
                  <th className="px-2 py-2 text-right font-normal">Coins</th>
                  <th className="px-6 sm:px-2 py-2 text-right font-normal">Ticket</th>
                </tr>
              </thead>
              <tbody>
                {s.rows.map((row) => {
                  const mineRow = address && row.wallet === address.toLowerCase();
                  return (
                    <tr key={row.wallet} className={`border-t border-white/5 ${mineRow ? "bg-white/[0.04]" : ""}`}>
                      <td className="px-6 sm:px-2 py-2 font-mono text-zinc-500">{row.rank}</td>
                      <td className="px-2 py-2">
                        <a href={`${explorer}/address/${row.wallet}`} target="_blank" rel="noreferrer" className="hover:underline text-zinc-200" title={row.wallet}>
                          {mysticName(row.wallet)}
                        </a>
                        {mineRow && <span className="ml-2 text-[10px] tracking-widest uppercase text-zinc-500">you</span>}
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-white">{fmtPoints(row.points)}</td>
                      <td className="px-2 py-2 text-right font-mono text-zinc-400">
                        {fmtUnits(BigInt(row.volume), quoteDecimals)} {quoteSymbol}
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-zinc-400">{row.activeDays}</td>
                      <td className="px-2 py-2 text-right font-mono text-zinc-400">{row.coins}</td>
                      <td className="px-6 sm:px-2 py-2 text-right font-mono text-zinc-400">{row.ticket ? "✓" : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {s.swapsError && s.state === "running" && <p className="text-xs text-zinc-600">Pool trades are a little behind the chain; they are counted as they are read.</p>}
      </div>
    </section>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="label">{label}</div>
      <div className="display text-2xl text-white">{value}</div>
    </div>
  );
}

/** what a wallet still lacks for a ticket, in words */
function ticketGap(me: { volume: string; activeDays: number; coins: number }, r: SprintView["rules"], quoteDecimals: number, quoteSymbol: string): string[] {
  const out: string[] = [];
  const need = BigInt(r.ticketQuote) * 10n ** BigInt(quoteDecimals) - BigInt(me.volume);
  if (need > 0n) out.push(`${fmtUnits(need, quoteDecimals)} ${quoteSymbol} more of counted volume`);
  if (me.activeDays < r.ticketDays) out.push(`${r.ticketDays - me.activeDays} more day${r.ticketDays - me.activeDays === 1 ? "" : "s"} with a trade`);
  if (me.coins < r.ticketCoins) out.push(`${r.ticketCoins - me.coins} more coin${r.ticketCoins - me.coins === 1 ? "" : "s"}`);
  return out;
}
