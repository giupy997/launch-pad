# Points and referrals

A season-based points system for the launchpad **on LitVM**: every wallet
earns points for what it does on the pad, a public leaderboard ranks them, and
an invite link gives both sides a bonus. Everything is derived from the chain,
computed off-chain, and tied to wallet addresses, so it costs nothing on-chain
and needs no new contract next to the immutable pad.

It is one of four features that come with LitVM, not with Base (see
*Coming with LitVM* at the end). Until LitVM mainnet is live it runs **on the
Liteforge testnet only**, against the pad already there, as a rehearsal:
testnet points are for testing, are worth nothing and are wiped when mainnet
opens. On Base the site only announces it.

Points are a record of contribution. They are not a token, and nothing on the
site or in an announcement promises one: what a season's points unlock is
announced when the season closes, never before.

## What is rewarded, and why these numbers

The unit is tied to money that really leaves a trader: of every curve trade,
0.2% of the amount goes to the pad's treasury, whatever the coin's own fee
split. **A point is one ten-thousandth of an LTC that reached the treasury**,
which is the same as saying **20 points per LTC traded**, buy or sell (zkLTC
on LitVM, one LTC each; the figure reads the same for cbLTC on Base). That is
the whole base layer, and it is what makes the system hard to farm: however
you move LTC through the pad, the points you get are proportional to what you
gave up, and the same 0.2% funds whatever the points unlock. Nobody can take
out more than they put in.

Why not fees as a whole: a creator setting a 10% tax on their own coin and
trading it pays that tax to themselves. Why not volume with a multiplier per
coin: the same. The treasury cut is the one piece of a trade that is uniform
and gone for good.

On top of the base layer, bonuses for what makes the pad grow. Each is bounded
by something that costs real money:

| Event | Who | Bonus | Why it cannot be farmed cheaply |
|---|---|---|---|
| A coin graduates | every wallet still holding it at the graduation block | +50% on all the trade points it earned on that coin | proportional to fees already paid; a dust balance only keeps what you bought |
| A coin graduates | its creator | 2,000 points (the equivalent of 100 LTC traded) | graduating your own coin alone costs about 40 LTC of slippage into the locked pool, 18× the price of the same points earned trading |
| A coin graduates | its first 25 distinct buyers | twice the trade points each earned on the coin, 100 points at most | needs the graduation above, and the bonus is a multiple of fees already paid: 25 dust buys among the first earn dust |
| Referral | the inviter | 10% of the invitee's trade points, for the season | an inviter inviting their own second wallet gets a 10% discount on their own points, nothing more |
| Referral | the invitee | +5% on their own trade points for 30 days after accepting | same |

Held back for a later version, with their caveats: a daily streak multiplier
(powerful for engagement, trivially gamed with one dust trade a day unless the
trade has a minimum size), and holding points per day (rewards not selling,
but valuing a position at the curve price lets a creator's own buys inflate
it; would need a per-wallet daily cap).

Trades on hidden coins (`HIDDEN_TOKENS` in the site's config) do not count.
Nothing else is excluded: a creator trading their own coin pays the same 0.2%
as anyone.

Worked example. A wallet buys 2 LTC of a coin and later sells 1 LTC of it:
3 LTC of volume, 60 points. The coin graduates while the wallet still holds
the rest: +30. It was among the first 25 buyers: +100. It came in through an
invite within the last 30 days: +3 on the 60. Total 193, and the inviter gets 6.

## Seasons

Points accrue in seasons, each on one chain:

- **Season 0, Liteforge testnet, now.** From the testnet pad's deploy block
  (57,741,789; the v11 rehearsal pad at `0x39D1…ef7F`, quoted in native zkLTC
  with a 0.05 zkLTC virtual reserve, so that a curve graduates on faucet
  money; the v9 pad's season was wiped with it) until LitVM mainnet opens. A
  rehearsal of the whole thing: indexer, rules, leaderboard, invites. Worth
  nothing, says so on the page, wiped at the end.
- **Season 1, LitVM mainnet.** Opens with the receiving pad's first block
  (`DeployLitVM.s.sol`, the one the Base coins migrate to) and runs until a
  date set when it opens. Its ranking is the first that counts.

Base has no season: what happened on Base can still be honoured at Season 1
as a one-off genesis credit (the Base trades are indexed anyway, by the same
code), an open choice below.

Rules may be tuned during a season (weights, a new bonus), and the doc and the
site say so. Tuning is safe because points are never stored as the source of
truth: they are recomputed from the indexed trades, coins and referrals, so a
rule change replays the season deterministically.

## The Sprint

A sprint is a week with a board of its own, beside the season and without
touching it: everyone starts from zero at a start block, only what happens
up to the end block counts, and the season's ledger is as it was. The first
is the **Notus Event** on Liteforge (the name the page gives it), 500 dollars in NOTUS: from block
76,476,000 (about 2026-11-30 18:00 UTC) to block 78,895,199 (about
2026-12-07 18:30 UTC). The rules are code, `web/lib/points/sprint.ts`, and
the same facts the season reads.

Why not the season's board: by 2026-11-13 its first place stood at 19,687
points, 18,000 of them from the 2,000 a creator gets for a graduation, and a
graduation of one's own coin cost 0.58 zkLTC. Measured that day: the board
could be topped with 1.76 zkLTC, and a wallet washing its own coin paid 0.2%
of the volume, the treasury's share, the rest coming back to it as the coin's
creator (`SECURITY.md`, the 2026-11-13 review). A prize on that board would
have gone to whoever scripted it. The Sprint's rules close those roads:

| Rule | Figure | Why |
|---|---|---|
| Trading | 20 points per zkLTC, buy or sell, on a coin's curve or in its pool | the season's base rate; the pools count here, or graduated coins would be out of the event |
| The daily cap | the first 3 zkLTC a wallet trades a day: 60 points a day, 420 in the week | testnet zkLTC is scarce: a wallet on faucet money reaches the same maximum as one with a hundred, and what wins is coming back each day |
| First buyers | among the first 25 buyers of a coin, its creator aside: double on that coin, inside the same 60 a day | finding a coin early is worth half the volume, never more points |
| A graduation | 100 points to the creator of a coin that graduates in the window, once per wallet | a fifth of the week's trading, not ninety times it, and once |
| One's own coins | trades on a coin the wallet created, or whose creator fees it receives, do not count | points come from other people's coins |
| Referrals | none | a second wallet of one's own would pay itself |

A day is 345,600 blocks, what the season's 0.25 s a block makes of a day;
the chain made them in 24.07 hours the week before (0.2507 s a block over
2,419,200 blocks, measured 2026-11-27). The window is announced as block
numbers, because a block is what the contract and the indexer agree on; the
hours are estimates and the page says so. They move when the chain stops: on
2026-11-28 it made 295,313 blocks in a day, and a start first set for the
29th had slipped by more than four hours when it was moved to the 30th. A
halt during the event makes that day longer for everyone alike. The page's
hours are counted at the chain's usual pace, the median of its last twelve
stretches of 43,200 blocks (`usualPace` in `web/lib/points/pace.ts`), not at
the last day's average: a halt stays in an average for a day, and on
2026-11-29 the average (0.288 s a block) put the start three and a half
hours after the hour the usual pace (0.251) gives.

**The ranking** is by points. With a cap, ties are the rule and not the
exception (a wallet that trades its 3 zkLTC every day ends at 420, with a
graduation 520), so the order among equals is part of the rules: more days
with the full 3 zkLTC traded, then more different coins traded, then whoever
earned their last point first. Coming back every day and trading across the
pad beats being quick on the last day.

**The prizes.** The first five of the board: 100, 60, 40, 30 and 20 dollars.
Five more wallets are drawn, 50 dollars each, among those that hold a ticket
and are not among the five: a ticket takes 5 zkLTC of counted volume,
activity on 4 of the 7 days and 3 different coins, one ticket a wallet. The
draw is decided by the hash of block 78,896,199, a thousand blocks after the
end, which does not exist while anyone can still trade: the ticket holders
in the order of their addresses, and for each prize the hash of (the block's
hash, the prize's number) names one of those still in (`drawWinners`).
`node points/sprint-winners.ts` reads the final board from the service and
the hash from the chain and prints the ten wallets; anyone with the board
(`/points/liteforge/sprint?full=1`) and the hash gets the same ten. Paid by
hand in NOTUS on Base, at the closing day's price, to the same addresses,
from the team wallet.

**The pools.** The season scores the pad's curve, whose events name the
trader. A pool's `Swap` does not: on a buy its recipient is the buyer (the
router sends the coins straight to them), on a sell it is the router, which
unwraps the zkLTC on its way to the seller. So the indexer reads, over the
sprint's window alone, the pairs' `Swap` logs and the coins' `Transfer` logs
in one filter: a sell is the trade of whoever sent the coins into the pair
in the same transaction, just before the swap. A swap by the pad or by the
pool's migrator is the protocol's, nobody's trade. Checked on the live chain
on 2026-11-27: 63 pools, 29 swaps in 600,000 blocks, each given to a wallet,
the twelve looked at being the transaction's own sender. A coin's pool is
what the chain says it is (`graduatedVia` on the pad, `pairOf` on that
migrator, `token0` on the pair), asked once and kept in `pools.json`; no
swap is read past a graduation until its pool is known. Who receives a
coin's creator fees is read from the pad (`feeRecipient`) for the coins
traded in the window and believed ten minutes.

What the rules do not stop: many wallets. Each needs its own faucet zkLTC,
four days and three coins for a ticket; the draw takes one ticket a wallet.
A sprint is a contest of attendance, and is worded as one.

## Referrals

The invite link is the wallet address: `notus-pad.fun/?ref=0x…`. No codes to
generate or store; a vanity name can come later.

Accepting is a signature, not a transaction: the invitee signs the plain
message `Notus referral · I was invited by 0x… · Season N` (EIP-191) from
their wallet, once, and the service stores the binding. Why a signature:
without one, anyone could post a binding for somebody else's wallet and steal
their referral, or bind them to a stranger. Why not on-chain: the pad is
immutable, and a router that buys on the invitee's behalf to emit an event is
more friction than a free signature.

Rules: one inviter per wallet, forever; a wallet cannot invite itself; the
binding can happen at any time (before or after the first trade) and the
bonuses apply to trade points earned from that block on, never to the past.
The link is kept in the browser (`localStorage`) from the first visit, and the
site asks for the signature when a wallet connects with a pending invite,
with a clear line on what both sides get and a "not now". Bindings are per
chain: a testnet invite does not carry into Season 1.

## How it runs

One long-running Node process on the VPS (`points/service.ts`), a systemd
unit, Caddy in front (`points/deploy/Caddyfile`), the site reading it through
a same-origin API route. No framework, no database, no native modules: Node
22 runs the TypeScript directly, the facts live in JSON lines on disk,
`fetch` talks to the RPCs. The logic sits in `web/lib/points/`, so it
resolves viem from the site's node_modules and the site reuses the same rules
and the same invite message. One process serves every chain it is configured
for (today Liteforge, later LitVM mainnet), each with its own pad address,
deploy block, RPCs and quote decimals (18 for native zkLTC, 8 for cbLTC).
Running it: `points/README.md`.

**Indexer.** Reads the pad's logs in ranges the chain's public nodes accept
(1,999 blocks on Base, measured; Liteforge takes far wider ones; the size is
configured and learned from a refusal like the site does), 60 blocks behind
the head so a reorg never credits a trade twice. Only four events matter, all
with the fields we need in their topics or as plain uint256 words, so there is
no ABI decoding to depend on, and they are the same on every pad the site
reads (one ABI decodes all of them today):

- `TokenCreated(token, creator, …)`: a coin and its creator.
- `Bought(token, buyer, ethIn, tokensOut, fee)` and
  `Sold(token, seller, tokensIn, ethOut, fee)`: a trade, its volume in the
  quote (`ethIn` or `ethOut`), its tokens.
- `Graduated(token, raisedEth)`: the block that fixes the holder, creator and
  early-buyer bonuses.
- `FreezeAnnounced(freezeBlock)`: on a pad being migrated out, the season's end.

Holdings at graduation need no Transfer logs: before graduation a LaunchToken
only moves through the pad, so a wallet's balance is its buys minus its sells.

**Data** (`points/data/<chain>/`), the facts as the source of truth and a
ledger derived from them, never stored:

```
events.jsonl      the pad's events as read: created, bought, sold, graduated, freeze (append-only)
referrals.jsonl   the invite bindings: invitee, inviter, block, time (append-only)
meta.json         the last block indexed, the rules version, the getLogs size the nodes taught
ledger            in memory: wallet, kind, points, coin, trade, block
                  kind: trade | grad_holder | grad_creator | early | ref_inviter | ref_invitee
```

The ledger is recomputed from the events after every pass and on every
start, so a change of weights (and of `RULES_VERSION`) replays the whole
season on the next restart. Everything is tested against fakes of the real
nodes and made-up pads: `node --test --experimental-strip-types
web/lib/points/*.test.ts`.

**API** on `127.0.0.1:8789`, JSON, GET answers cached half a minute, the
chain in the path:

```
GET  /:chain/season                   chain, season, the rules, what is indexed
GET  /:chain/leaderboard?limit=100    rank, wallet, points, trades, volume, invitees
GET  /:chain/wallet/0x…               points by kind, rank, trades, volume, inviter, invitees, bonus end
GET  /:chain/coin/0x…/trades          the coin's curve trades from its birth, packed as the site's feed takes them
GET  /:chain/trades                   the pad's last day of curve trades, every coin together (the explore cards' volumes where the chain's node cannot scan a day)
GET  /:chain/coin/0x…/holders         who holds the coin, from its transfers: count, the top 100, contracts named
POST /:chain/referral                 { invitee, inviter, signature } → 201; 400 bad claim; 409 already bound; 429 too many
GET  /health
```

The two coin routes exist for the site's own `/api/trades` and `/api/holders`
on a chain with no archive node (Liteforge): its node takes 2,000 blocks an
`eth_getLogs` (Zeeve's, from 2026-11-12; Caldera's took 9,000 in about two
seconds) and the chain makes some 200,000 blocks a day, so a Netlify function, with ten seconds, could read
minutes of a coin's life and never its history, and a coin's page there
showed no chart and "Holders ≥ 0". The service has the history already: it
reads the pad's events without a time budget, and since 2026-10-19 every
coin's `Transfer` as well (the coins known so far, in one filter, a stretch a
pass; a service that never read them starts at the deploy block, and
`transfersLast` in the health says how far it is), summing balances per
wallet. A holders answer is `partial` while the transfers lag the pad's
block; the contracts among the largest balances (the pad with the unsold
supply, the pool, the migrator) are asked for their code once and named, not
counted. Pool swaps after a graduation are not the pad's events: the site
reads them from the chain, from the service's block on, and says when the
pool's earlier swaps are missing. A coin the pad never created is 404, so
the site scans nothing for it.

Caddy exposes it under the desk's hostname, `desk.notus-pad.fun/points/*`,
no new DNS (`points/deploy/Caddyfile`; the Litecoin desk it was named for is
parked). The site proxies it at `/api/points/*` (`POINTS_URL` in Netlify's
environment), with the edge caching GETs for 30 seconds and passing POSTs
through; the service rate-limits POSTs by IP.

**Site.** Everything below shows on a LitVM chain (Liteforge today) and only
there; on Base, `/points` is the *Coming with LitVM* page.

- `/points`: the season banner (which season, what counts, how long it has
  run, and on the testnet that it is a rehearsal), the leaderboard, and, with
  a wallet connected, "your points" with the breakdown and your invite link
  with a copy button. The explainer is short and uses the table above in words.
- Profile: a "Points" section at the top with rank, points by kind, the invite
  link, the invitees and what they brought.
- Trade box: a one-line hint under the quote, "≈ +40 pts", so every trade
  shows what it earns.
- Explore: a thin "Season 0 is on, testnet" strip linking to `/points`.
- Layout: a client component that reads `?ref=` into `localStorage` and, when
  a wallet connects with a pending invite, offers the signature.

## Rollout

1. This document agreed, with the open choices below settled.
2. `points/` service: indexer, ledger, API, `points/deploy/notus-points.service`
   and the Caddy block; configured for Liteforge; backfill Season 0 from the
   testnet pad's deploy block. **Done**: `points/README.md`.
3. Site: proxy route, `/points` (live on Liteforge, the roadmap page on Base),
   the profile section, the trade-box hint, the referral capture and
   signature; the *Coming with LitVM* section on the About page. **Done**:
   `web/app/api/points/`, `web/app/points/`, `web/lib/points/client.ts`,
   `components/{PointsCard,SeasonStrip,InviteLink,InviteCapture}.tsx`; Netlify
   needs `POINTS_URL=https://desk.notus-pad.fun/points`.
4. Rehearse on the testnet with real wallets: trades, a graduation, invites.
5. At LitVM mainnet: add the chain to the service, open Season 1, announce it
   with the invite links.

## Coming with LitVM

The four features are a set, and none of them belongs on Base: the Base pad
is the bridge to LitVM, not the destination. In the order they can land:

1. **Points and referrals**: this document. Rehearsed on the testnet now.
2. **Badges**: soulbound NFTs minted from the same ledger (first 25 of a
   graduated coin, graduated creator, top 10 of a season). Status only, free
   to mint, nothing financial.
3. **Staking**: fee-sharing for graduated coins, the yield being the real fees
   the pad and the pools earn, never emissions. Possible only after
   graduation, since a coin on its curve moves only through the pad, and only
   once there are coins and fees worth sharing. No "APY" is quoted anywhere:
   the page shows what was actually paid out.
4. **Liquidity rewards**: for liquidity added to a graduated coin's pool, paid
   from the same real fees, with the pool's measured fee return shown as a
   fact, not a promise.

## Open choices

- **The weights.** 20 points per LTC traded; +50% holder bonus; 2,000 to the
  graduated creator; 100 to each of the first 25 buyers; 10% to the inviter,
  +5% for 30 days to the invitee. The base rate only scales the numbers; the
  bonuses are what shape behaviour. The testnet season is where to try them.
- **Season 1's length.** Set when it opens: three months is a sensible first.
- **A genesis credit for Base.** Whether Season 1 opens with a one-off credit
  for what each wallet traded on Base (the same 20 per LTC, or a capped
  amount), as a thank-you to the first traders. Proposed yes, capped.
- **What Season 1 unlocks.** Decided and announced at its close. The honest
  options are a share of the treasury's LTC of the season, or priority and
  badges. Never worded as a token.
- **Whether a bare referral link counts without a signature.** Proposed no,
  for the reasons above.
