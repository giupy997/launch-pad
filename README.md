# Notus

**https://notus-pad.fun** — a token launchpad on Base, quoted in cbLTC:
Litecoin wrapped by Coinbase, one LTC in custody for every token, with a
public proof of reserves. What it is, how keys are handled and how to reach
us: [notus-pad.fun/about](https://notus-pad.fun/about); email notuspad@gmail.com.

The same Solidity contracts run on LitVM's Liteforge testnet (Litecoin's EVM
layer 2; its mainnet is expected later in 2026), where the move of the Base
pad's coins to LitVM is rehearsed and the points' season 0 runs. Where the
contracts ran before Base, and what the project was before the contracts:
[Earlier deployments](#earlier-deployments).

## Structure

- `contracts/` — smart contracts (Solidity + Foundry)
  - `src/Launchpad.sol` — **v12**: factory + bonding curve (constant product
    with virtual reserves), graduation with automatic DEX migration (manual
    fallback if the DEX leg fails); on-chain token metadata (1:1 logo URI,
    website, X, Telegram, livestream URL) editable by the creator; curves
    quoted in the chain's coin or in a whitelisted ERC-20 (cbLTC on Base).
    **Fees, on the curve and on the pool alike**: the launchpad's fee —
    0.5% a side, whole to the treasury, stamped on each coin at creation
    (`FeeConfig.platformBps`, so a later `setFeeBps` touches new coins
    only) — plus the coin's own tax, up to 10% on buys and on sells, fixed
    at launch (`createTokenWithFees`, `FeeConfig`), which alone funds the
    four shares its creator fixed: the creator (`claimCreatorFees`,
    redirectable with `setFeeRecipient`), its holders as pro-rata cashback
    (`claimCashback`; in the repository's pad, not in the v12 deployed on
    Base, `claimCashbackFor` sends it to the wallets that have not come for
    it), a burn pot that buys the coin back on its curve or
    its pool and burns it (`buybackAndBurn`, anyone may call it) and a
    liquidity pot that joins the pool at graduation. After graduation the
    token itself takes the same rates in coins on every transfer that
    touches one of the coin's registered pools (a buy, the pool paying out;
    a sell, the pool being paid; liquidity added or removed by anyone but
    the pad's migrator), parks them in the pad (`taxTreasury`, `taxPot`),
    and anyone's `harvest` on the migrator sells them a slice at a time (all
    at once while a freeze is announced) and pays everyone their share
    (below). Wallet-to-wallet transfers pay nothing. The freeze and
    `migrateOut` for a move to another chain
    (`MIGRATION.md`); v12 itself launched clean on Base, v11 left running
    with its coins (`LAUNCH-BASE-V12.md`). The pad is
    split under the EIP-170 size limit: `LaunchpadBase.sol` (storage,
    events, errors, the shared internals), `Launchpad.sol` (the live
    surface) and `LaunchpadMigration.sol` (the migration functions, and
    `claimCashbackFor` for the Launchpad's want of room, run at
    the pad's own address by delegatecall from its fallback; tooling calls
    them through `interfaces/ILaunchpadMigration.sol`); `migrationOperator`
    may run a migration into the pad without the timelock's delay, delivering
    only what the snapshot's Merkle root (committed through the timelock)
    proves: a leaf per coin, a leaf per holder's balance
    (`script/MerkleTree.sol`, `script/merkle.mjs`). A coin is named by its
    `id`, its address on the pad it comes from, never by its ticker, which
    two coins may share: one token per id (`migratedCoin`; in the
    repository's pad, the v12 on Base reserves the ticker). v11's
    pre-markets, RWA quote lists and `setFeeSplit` are gone (the old
    adapters and tests are parked in `contracts/legacy/`)
  - `src/LaunchToken.sol` — ERC-20 created by the launchpad; transfers locked
    until graduation; after it, every transfer the launchpad names a rate
    for (a trade with one of the coin's pools) leaves that rate with the
    launchpad, in coins, and tells it (`onTax`); `MAX_RATE` 15% caps what
    the launchpad can ever answer
  - `src/interfaces/IDexMigrator.sol` — pluggable DEX adapter (one per chain)
  - `src/ZapRouter.sol` — one-transaction ETH trades on asset-quoted coins:
    on the curve, ETH swapped for the quote asset on the DEX (a pre-market
    leg from the Robinhood pad stays in the code, unused on Base); and, since
    v2, in a graduated coin's pool — `zapPoolBuy` (ETH → the quote on the
    DEX, the quote → the coin in its pool, the pair paying the caller) and
    `zapPoolSell` (the coin → the quote in its pool, the quote → ETH, sent
    to the caller), the coin's charge taken on the pool leg as on any pool
    trade, every minimum checked on the leg it guards, nothing kept between
    two transactions. `SlipstreamZapRouter` is the one for Base (Aerodrome
    Slipstream's router shape)
  - `legacy/` — the graduation adapters of the earlier chains, `NotusV4Hook`
    (a Uniswap v4 hook that also took a pool fee, for the v7.4 pad) and
    `UniV3Migrator` (v7.3 and earlier), with their tests: parked, not built
  - `src/UniV2Migrator.sol` — v3: graduation adapter for chains whose DEX is
    Uniswap v2 (Base, LitVM): seeds the pool at the curve's final price,
    keeps the LP tokens forever and registers the pair with the pad as the
    coin's taxed pool. Nothing of the reserve is ever traded into or
    deposited at a price somebody else set: a pool pre-seeded at another
    price is nudged to ours only when that costs next to nothing, otherwise
    the reserve is parked, still the coin's, for a `seed` once the pool is
    back at our price (the v1 adapter traded the pool back to our price and
    joined it; that is how the Base v9 pools were taken, below). **`harvest`**
    (anyone): takes a slice of the fees waiting in coins at the pad — at
    most what sells for half a percent of the pool's quote side, once a
    block; everything at once while a freeze is announced — burns the burn
    share without selling it, deepens the locked liquidity with the
    liquidity share when, on the exact amounts of the sale, the pool mints
    for it (else the share is sold whole and its quote goes to the burn
    pot), sells the rest on the pool and hands the quote to the pad
    (`poolFee`): the launchpad's part to the treasury, the creator's and
    the holders' shares booked as a curve fee would be, a twentieth of the
    treasury's part to whoever called. A trade wrapped around a capped
    harvest pays the coin's tax on both legs and Uniswap's fee: it earns
    nothing. Once a freeze is announced there is no cap: both buckets sell
    whole in one call at the pool's price with no minimum, so large ones
    can be sandwiched, and the migration runbook empties the buckets before
    announcing and keeps them small through the notice (`MIGRATION.md`).
    The Uniswap router's plain swap functions do not fit these pools: with
    the coin going in (a sell, or an exact-output buy) the pair receives
    less than the router sent and reverts on its invariant; with the coin
    coming out the plain exact-input buy goes through but delivers the
    quoted amount less the rate, unchecked. Swap with the
    `...SupportingFeeOnTransferTokens` variants, as the site does;
    exact-output swaps are not supported
  - `Launchpad.migrateToken` / `migrateBalances` — the owner's or the
    migration operator's, once per coin: re-creates a coin from a frozen
    ledger — Notus on Litecoin, or an earlier pad (Base v11) — with its
    curve state, fee configuration, metadata and holder balances, funded in
    the chain's coin or in an ERC-20 quote (cbLTC), so trading continues at
    the same price; `script/MigrateFromLedger.s.sol` drives it from the file
    `script/snapshot-evm.mjs` (or the parked
    `parked/litecoin/migration-snapshot.ts`) writes, in `litecoin/migration/`;
    `script/rehearse-local.sh` rehearses the whole move on one anvil node
    (both quotes, owner or operator), `script/rehearse-base-fork.sh` a
    same-chain move (Base v11 → v12) on a fork of Base — built and
    rehearsed, not used: v12 launched clean
- `parked/` — the two contract-less launchpads, **parked**: kept for the
  record, not served by the site, not built, not run. **Notus on Zcash**
  (testnet: one shielded address and a bonding-curve ledger replayed from
  encrypted memos) and **Notus on Litecoin** (the same idea on a transparent
  chain: one desk address, instructions in OP_RETURN, balances owned by the
  paying address), with their pages, desks and tools. What is there, why,
  and how to bring a section back: [parked/README.md](parked/README.md)
- `litecoin/migration/` — the EVM migration's working directory (not part of
  the parked ledger): the snapshot files `MIGRATION.md` and the rehearsal
  scripts write and read
- `ops/` — the owner's watch (timelocks, pads, the pads' books, site → Telegram), the timelock operations, and `liteforge-endpoint.mjs`, which checks a new Liteforge RPC endpoint against the chain's fingerprint and writes it wherever the repository names the old one, see [`ops/README.md`](ops/README.md)
- `web/` — Next.js 16 + React 19 + wagmi v2 + viem frontend
  - `/` Explore: the pad's list is read in groups of thirty coins by their
    place in the pad's list (`useTokens` in `web/lib/hooks.ts`): each group
    shows as soon as its own reads answer, the newest asked first, and a
    group whose request failed is asked again without holding the others; a
    list over a hundred coins re-reads its curves once a minute and its
    metadata every five. King of the Hill (the coin on its curve closest to
    graduating, with the shape of its day, its price, volume and holders),
    the Contenders behind it, then every coin under Trending / New /
    Graduated tabs with a sort menu (recently graduated, last trade, market
    cap, 24h volume, bonding progress, newest, oldest), a search box and a
    choice of cards or rows, twenty-four coins at a time with a "Show more"
    under them; every figure computed once per coin from the
    on-chain list (multicall, 5s refresh) and the day's trades, each coin
    formatted in its own quote. The browser keeps the reads between visits
    (`web/app/providers.tsx`), within a budget of 1.5 million characters
    (`web/lib/persist.ts`): a coin's page and the other single reads up to
    a third of it, then the list of the chain the page is on, a group at a
    time and whole, the newest coins first; written when the browser is
    idle, every fifteen seconds at most, and when the page is put away. The
    other chain's list is read ahead of a switch only while it is short
    (200 coins): Liteforge's 1,496, read from the Base home on every visit,
    were nine megabytes of answers and a kept cache of 9.8 MB. The chain
    last chosen is wagmi's cookie, kept as the browser left it across the
    creation of the config (`web/lib/config.ts`). A coin's name and ticker
    are its creator's and the contract sets them no length (the create form
    does, a coin created straight on the pad has none): a card, a row and
    the coin's header cut each to its line, the whole of it in the title,
    and a line of figures prints the ticker's first twelve characters
    (`shortTicker` in `web/lib/sanitize.ts`); characters that are not seen
    and turn the text's direction are left out of both (`cleanLine`), and a
    description is printed as far as its first 600 characters. A logo is
    shown when it is a PNG, a JPEG, a WebP or a GIF by its own bytes and
    holds 2,048 pixels a side at most (`web/lib/imageType.ts`), inline in
    the coin's metadata or fetched by the site's proxy (`/api/img`): an SVG
    is not, nor an image of a hundred megapixels in a few kilobytes
    (`SECURITY.md`, L-24)
  - `/create`: token creation with logo (1:1) and social links, a searchable
    pair picker over all 64 quote assets (grouped Pre-IPO / ETFs & commodities
    / Stocks, with official logos) and the irrevocable fee-destination choice;
    on a cbLTC curve the dev buy, paid in ETH through the zap or in cbLTC, goes
    out with the launch as one atomic batch where the wallet batches calls
    (EIP-5792): the launch, a guard on the coin's foretold address
    (`setFeeRecipient`, the creator's alone, so a coin somebody created in
    between reverts the whole batch) and the buy (`web/lib/launch.ts`); any
    other wallet sends the launch, then the buy right after it confirms
  - `/token/[address]`: a header with the contract address first (copied
    in a tap), the creator, when the coin was launched, its buy and sell tax,
    the pool fee once graduated and the day's volume, with the market cap and
    the 24h change on the right; curve stats and progress bar; buy/sell box
    with on-chain quotes, automatic approve and 1% slippage guard; price
    chart; under it two tabs, Trades and Holders. An address the app chain's
    launchpad does not know is looked up on the other chain's launchpad
    (`components/CoinElsewhere.tsx`): a link to a testnet coin opened with
    the app on Base takes a visitor without a wallet to Liteforge at once,
    and offers the switch to one with a wallet connected. The trades come from
    `/api/trades` (the pad's events scanned once on the server, cached in
    Netlify's durable cache, one entry for every edge node, twenty seconds
    fresh and, when the answer is whole, served stale for an hour while the
    next scan runs behind it; the browser then reading
    only the blocks mined since into its
    localStorage cache; the browser scans by itself when the server does not
    answer). On a chain with no archive node (Liteforge, where the node takes
    2,000 blocks an `eth_getLogs` and the chain makes some 200,000 a day)
    the coin's history comes from the points service,
    which read it without a time budget (`POINTS.md`, the coin routes), and
    the nodes are asked only for the blocks since; the same for the holders
    below, and for the day of volumes the explore cards rank by (`token=all`),
    which the service answers from its record of the pad's trades. The holders come from `/api/holders` (`web/lib/holders/count.ts`):
    the coin's Transfer logs read from the chain, in one `eth_getLogs` where
    a node takes the whole span and in rounds of ranges otherwise, then every
    balance in one multicall, contracts (the pad, the pool) named rather than
    counted; the addresses seen, the block read up to and the last count
    live in the Netlify Blobs store `holders`, so a request reads only new
    blocks, `partial: true` while an old coin's history is still being read.
    Every step runs against the function's ten seconds: the rounds stop at a
    deadline with what they read, the balances get the time left, and when
    that is too little or their reads fail the last count kept is answered
    (as `partial`) rather than nothing; the browser asks again in seconds
    after a route that did not answer. `&debug=1` for what a count did and
    the nodes' last refusals. Embedded
    livestream player (YouTube/Twitch allowlist) with LIVE badges in Explore;
    creator panel to edit the website, X and Telegram links, go live and redirect fees
  - `/api/*` routes and Netlify's CDN: the CDN leaves the query string out of
    its cache key unless a response says otherwise, so every route whose
    answer depends on the query (`holders`, `trades`, `img`, `points`) sends
    `netlify-vary: query`; without it every coin is served the first coin's
    answer. The browser also checks the chain and coin an answer names. The
    server's scans of Base read a keyed node first when `BASE_RPC_URLS` (the
    site's environment, comma-separated, never in the repo) names one: the
    public nodes no longer serve a coin's whole history to a server (Base's
    rations by IP and takes 500 blocks a call, publicnode only recent
    blocks), so without it a scan over old blocks can stall for good. The
    cap one node takes per `eth_getLogs` is learned per node, and a long
    span is tried in one request before being cut into ranges. A node that
    refuses sits out, longer each time it refuses again (4 s to a minute),
    and five minutes when it refuses the key itself: on 2026-12-05 the keyed
    node answered "monthly capacity limit exceeded" over an unpaid invoice,
    every range still went to it first, and the trades of Base answered 503.
    With the keyed node out the scan now falls to publicnode, the one public
    node of Base that still serves a scan (mainnet.base.org answers 429 to
    `eth_getLogs`, drpc's free plan takes 100 blocks a call, 1rpc 50), and
    reads Notus's 500,000 blocks in four to five seconds. Two keyed nodes in
    `BASE_RPC_URLS`, from two providers, remove the single point.
  - `/api/health`: one answer for an uptime monitor, 200 while Base's nodes
    and the Blobs store answer, 503 otherwise, with every check's result (the
    testnet's nodes and the points service are reported, not decisive)
  - `/developers`: how to read Notus without the site, for bots, terminals
    and monitors: the contracts and the events to follow on Base, and the
    two API routes the site keeps stable (`/api/launchpad/tokens` and
    `/api/health`) with their fields, caching and the 240-a-minute limit;
    the other `/api/` routes are named as the site's own, free to change
  - `/api/launchpad/tokens?orderId=0&limit=100`: the token sync feed for
    GoPlus (the shape its launchpad partnership form asks for, 2026-11-04):
    every coin the Base pad created, in the pad's own order (`allTokens`,
    the position being the `orderId`), with the time of its creation block
    in milliseconds; the creation events read on the archive node only,
    since a public node answers an empty list for blocks it no longer keeps;
    503 without one. Cached durably for five minutes
  - `/swap`: ETH ↔ token swaps on the curve; token → token routed
    through ETH in two transactions
  - `/bridge`: "Get cbLTC" on Base (where cbLTC comes from, both balances;
    the buy box swaps ETH for it), the faucet and bridge notes on Liteforge
  - `/profile`: connected wallet holdings and created tokens
  - a notice under the header when the connected wallet is on Liteforge and
    its own node does not answer or lags the chain by thousands of blocks (a
    wallet that added the network before the endpoint move of 2026-11-10 still
    sends through the retired one, and its transactions fail with "Failed to
    fetch"): a button asks the wallet to take the new RPC, the URL is there to
    paste (`components/WalletRpcNotice.tsx`)

## Curve parameters

- Total supply: 1B per token; 800M sold on the curve, 200M reserved for the
  DEX, of which 190.48M seed the pool and 9.52M stay locked in the pad for
  good (the curve's virtual share: below)
- Virtual reserves: 1.25 ETH / 1.05B tokens → the curve raises ~4 ETH
- Launchpad fee: 0.5% on buys and sells (max 5%; `setFeeBps` changes it
  for coins created afterwards, each coin keeping the rate it launched
  with), whole to the treasury, on the curve and on the pool; a coin's own
  tax on top, up to 10% each way, fixed at launch, split as its creator
  fixed it: creator / holders (cashback) / buyback-and-burn / liquidity,
  on the curve and on the pool. A coin created with the plain `createToken`
  has no tax, so nothing but the launchpad's fee is taken on it
  (`feesToHolders` only names whom a tax would go to). The same holds for
  a coin created with `createTokenWithFees` and no tax either way: its
  split is of nothing. The site marks a coin "Rewards" and shows its
  cashback card only where a holders' share meets a tax (`paysRewards` in
  `web/lib/curve.ts`), and the create form sends a coin with no tax with
  no holders' share, so that the pad's `feesToHolders` does not answer
  true for it
- Buyback-and-burn: the burn pot buys the coin on its curve (a fee-free buy
  that raises the price and the reserve) or, once graduated, on its pool
  through the migrator, and burns what it gets — a slice at a time (half
  a percent of the curve's virtual reserve once a block, half a percent of
  the pool's quote side every five minutes), so a trade wrapped around a
  slice earns less than its fees and a run of slices has to be fronted for
  minutes a slice in the open; `burned` counts it, holders own `sold` less `burned`. The liquidity pot joins the pool's quote side at
  graduation (a deeper, slightly higher opening). Unspent pots leave with
  the reserve at `migrateOut` and arrive as pots on the other chain
- Graduation: once the 800M are sold out → curve trading closes and the
  200M reserve + raised quote (+ the liquidity pot) move automatically into
  a locked pool on the chain's DEX, in the same transaction; the fees go on
  there, taken in coins by the token on every pool trade and sold by
  anyone's `harvest` (above). The pool opens **at the price the curve closed at**: the quote
  that goes in (the raise and the liquidity pot) against as many coins as
  that price says, 190.48M of the 200M reserve, and the rest of the reserve
  stays locked in the pad for good (`lockedAtGraduation`), the curve's
  virtual share of the supply, as Pons does. Put in the pool as well, those
  coins would open it 4.8% under the closing price (192 / 200M against 252 /
  250M virtual), as the retired v9 and v10 pads on Base did. The liquidity
  pot deepens the opening without lifting it
- Holder cashback is spread over the eligible supply (every wallet, not the
  launchpad), with debts rounded up so the sum of all claims can never
  exceed what the contract holds
- Cashback waits in the pad until its holder claims it, without a term, and
  most never come: on Lester, 2026-11-13, 17 wallets had claimed 0.86 cbLTC
  and 2.90 cbLTC waited for 166 addresses. The v12 pad pays the caller of
  `claimCashback` and nobody else, and its module is fixed: nothing can
  send it for them. `claimCashbackFor(token, holders)`, in the repository's
  pad for the next stack, pays a list of wallets what each could claim, to
  the holder alone, called by anyone. It pays wallets, the delegated ones
  (EIP-7702: a third of Lester's holders) among them, and passes over
  contracts, which keep their claim: a push into a pool is skimmed by the
  first caller, into a locker it stays, into a vault it goes unaccounted. A
  wallet the quote asset refuses, or whose delegate reverts or wants more
  than 100,000 gas for a native payment, is passed over the same way and
  the batch pays the rest

## Deployments

| Chain | Contract | Address |
|---|---|---|
| Base (8453) | Launchpad | [`0x23231924281B34Bb28F10D854DB8D2DcBd7F78c5`](https://base.blockscout.com/address/0x23231924281B34Bb28F10D854DB8D2DcBd7F78c5) — **v12**, deployed 2026-10-09 at block 52,397,620 with `script/DeployBase.s.sol`, the site's pad since: quoted in cbLTC alone (50 cbLTC virtual reserve: ~47.6 cbLTC of opening market cap, 160 cbLTC raised to graduate); the launchpad's 0.5% a side whole to the treasury and the coin's tax on the curve and on the pool, sold by anyone's `harvest`; graduation into a locked Uniswap v2 pool at the closing price through `UniV2Migrator`: v5 [`0x60070f76f885616D675305624497ed0797303434`](https://base.blockscout.com/address/0x60070f76f885616D675305624497ed0797303434), deployed 2026-10-14 from this repository's code (harvest and buyback a slice every five minutes per coin, a freeze announced included, the liquidity leg decided on the exact amounts; see SECURITY.md H-02), set on the pad by the Safe through the timelock, executed 2026-10-15 at block 52,618,587 (before that, v4 [`0xaB950946E55Fbe4685F293924fA83529b5fDfEf1`](https://base.blockscout.com/address/0xaB950946E55Fbe4685F293924fA83529b5fDfEf1) from 2026-10-14, block 52,573,727, a slice a block, and v3 [`0x6f3303c520dE1a74a664c3EB3045cfb0380d40B3`](https://base.blockscout.com/address/0x6f3303c520dE1a74a664c3EB3045cfb0380d40B3) from the deploy, which sold the buckets whole under an announced freeze and decided the liquidity leg on an estimate; no coin graduated through either); the migration module `LaunchpadMigration` [`0x0F413C63Cfeb342Bcd1ae176DE896b530e02B2a2`](https://base.blockscout.com/address/0x0F413C63Cfeb342Bcd1ae176DE896b530e02B2a2) behind the pad's fallback; `LaunchTokenFactory` [`0x2662A5433f360176E3555D5EEc81AC5aCE5F36f9`](https://base.blockscout.com/address/0x2662A5433f360176E3555D5EEc81AC5aCE5F36f9); `SlipstreamZapRouter` [`0x15045E01b6A38f40695EEa0BB31aE0342f7Ee810`](https://base.blockscout.com/address/0x15045E01b6A38f40695EEa0BB31aE0342f7Ee810); owned by the `TimelockController` [`0xe28f446D3a1DB105F8F9b34A65474E1F6d256f76`](https://base.blockscout.com/address/0xe28f446D3a1DB105F8F9b34A65474E1F6d256f76) (24 h; proposer and canceller the Safe 2-of-3 [`0x934A82649b4ca538ff47d9090536837B7092d8F4`](https://app.safe.global/home?safe=base:0x934A82649b4ca538ff47d9090536837B7092d8F4) since the handover of 2026-10-12, the deployer's key `0x707f…9A02` revoked the same day; anyone executes). Verification: `contracts/verify/base-v12/` |
| Base (8453) | Launchpad v11 (**previous, left running**) | [`0xEfbB4ebdf5130cC4fC45899EeBA727fa2F55b5f4`](https://base.blockscout.com/address/0xEfbB4ebdf5130cC4fC45899EeBA727fa2F55b5f4) — **v11**, deployed 2026-10-04 at block 52,180,589 with `script/DeployBase.s.sol`, replaced by v12 on 2026-10-09 (`LAUNCH-BASE-V12.md`): not frozen, its coins (Notus, Lester) trade there still, on Uniswap and through the pad's contract on the explorer (the site no longer shows it), their cashback and creator fees claimable there; quoted in cbLTC alone (`0xcb17…445F`, 8 decimals, 60 cbLTC virtual reserve: ~57 cbLTC of opening market cap, ~192 cbLTC raised to graduate; the native quote is off); a coin's own fees (tax up to 10% each way, the pot split creator / holders / burn / liquidity); the freeze and `migrateOut` for the move to LitVM; graduation seeds a locked Uniswap v2 pool (token/cbLTC) **in the same transaction, at the price the curve closed at** (190.48M coins against the raise, 9.52M locked in the pad) through `UniV2Migrator` v2 [`0x8fB7f1D18F4b2ECC79da94aBF51f95B93E07d218`](https://base.blockscout.com/address/0x8fB7f1D18F4b2ECC79da94aBF51f95B93E07d218), which never trades against a pool somebody pre-seeded; its `LaunchTokenFactory` is [`0xac34DF8Cfb7Cd1d28441C5f17e294B07fb93EE4a`](https://base.blockscout.com/address/0xac34DF8Cfb7Cd1d28441C5f17e294B07fb93EE4a). Verification: `contracts/verify/base-v11/` |
| Base (8453) | first v12 stack (**unused**) | Launchpad [`0x272971D65Ae335De8A3f07d66a86540E2d58C5CF`](https://base.blockscout.com/address/0x272971D65Ae335De8A3f07d66a86540E2d58C5CF), deployed 2026-10-09 at block 52,397,444: its timelock `0x5643…8858` was given forge's stand-in sender (`0x1804…1f38`, no key exists) as proposer, so nobody can ever drive it — no fee, treasury or migrator change, no freeze. The pad would trade for ever as it stands; it is simply not used. Its `UniV2Migrator` `0x9b18…dbCd`, zap `0xD4E9…b094`, module `0xd765…e213`, factory `0xD01E…fDeD`. The deploy scripts now read the proposer from the broadcast itself and refuse the stand-in |
| Base (8453) | Launchpad v10 (**retired, unused**) | [`0xDd48A36aa65142A5CF111f485C2EFB26482b74C1`](https://base.blockscout.com/address/0xDd48A36aa65142A5CF111f485C2EFB26482b74C1) — deployed earlier on 2026-10-04 (block 52,172,805) with the atomic graduation and the v2 migrator but before the opening-price change (its pool would open 4.8% under the closing price); no coin was ever created on it. Its `UniV2Migrator` `0xe635…E2ba`, zap `0xb743…331a`, timelock `0x8606…3D04`, factory `0x2925…3786`; verified on Basescan, `contracts/verify/base-v10/` |
| Base (8453) | Launchpad v9 (**retired**) | [`0xcaB79e85BfC71C30E5BA65d35e1a2e2D909C42EF`](https://base.blockscout.com/address/0xcaB79e85BfC71C30E5BA65d35e1a2e2D909C42EF) — **do not launch on it.** Its two coins (Notus, Lester) were graduated and their pools taken in one transaction at block 52,105,142 ([`0xf1e2…8de4`](https://base.blockscout.com/tx/0xf1e2b917073cdc810b1a6a41f68eab97f8a21654f42c6e51ecd98d1bdc6e8de4)): the buyer that crossed the line starved the automatic migration of gas (the pad's `try/catch` let the graduation stand), minted Uniswap liquidity at a low price while the reserve waited on the pad, called the public `migrate`, and the v1 `UniV2Migrator` "rebalanced" that pool by buying the attacker's tokens with 143.6 (Notus) and 186.9 (Lester) of the ~192 cbLTC raised, which the attacker then withdrew; `script/pool-probe.mjs` reads the whole sequence. Both fixes are in v10: the graduation migrates atomically (no window), and the migrator never trades against a pre-seeded pool. The v9 stack: quoted in cbLTC alone (`0xcb17…445F`, 8 decimals, 60 cbLTC virtual reserve: ~57 cbLTC of opening market cap, ~192 cbLTC raised to graduate; the native quote is off); a coin's own fees (tax up to 10% each way, the pot split creator / holders / burn / liquidity); the freeze and `migrateOut` for the move to LitVM; deploy block 52,045,689; its `LaunchTokenFactory` is [`0x0287eD7e89b1D7B69Db08B16020341151E93F530`](https://base.blockscout.com/address/0x0287eD7e89b1D7B69Db08B16020341151E93F530); graduation seeded a Uniswap v2 pool (token/cbLTC) through `UniV2Migrator` v1 [`0x92329D494D4D098C95A87E381a4D60CA666edb1b`](https://base.blockscout.com/address/0x92329D494D4D098C95A87E381a4D60CA666edb1b); its timelock `0x24dc…6Dd8`, its zap `0x2C38…e756`. Verified on Basescan and Blockscout, `contracts/verify/base-v9/` |
| Base (8453) | v11 TimelockController | [`0xeDCe189855E9298C3f5b937fE9Ffe8D5261B9EB2`](https://base.blockscout.com/address/0xeDCe189855E9298C3f5b937fE9Ffe8D5261B9EB2) — the v11 pad's only owner, 24-hour delay; its proposer (`0x707f…9A02`) revoked on 2026-10-12 and nobody named since, so the pad keeps its settings for good (its coins trade on, cashback and creator fees stay claimable, its fees go to the treasury `0x24622320D93Da2d9c626EE469ad0C2c48a1ED7F7`) |
| Base (8453) | v11 SlipstreamZapRouter | [`0x072a77dC2a770504A1DA17e2fB6814C9cFf85254`](https://base.blockscout.com/address/0x072a77dC2a770504A1DA17e2fB6814C9cFf85254) — one-transaction ETH buys for the v11 pad, swapping on Aerodrome Slipstream's cbLTC/WETH pool (tick spacing 200) |
| Base (8453) | earlier stacks, unused | the first v9 stack at 30 cbLTC virtual (Launchpad [`0x0ba4…4955`](https://base.blockscout.com/address/0x0ba4dD0782e10a1D3946531dACC12F3797b74955), timelock `0xb97a…d92c`, `UniV2Migrator` `0x4D3C…4025`, zap `0xd740…3C55`), whose one coin its creator sold out of and relaunched here; Launchpad v7.7 [`0x2cF3…9580`](https://base.blockscout.com/address/0x2cF3e6281dddD13f4351781c584C3585e08d9580) with `UniV2Migrator` `0xcdF1…6725` and `SlipstreamZapRouter` `0x549D…9f8E`, never used, no way out for a migration; the first ZapRouter `0x07b2…b91b` on PancakeSwap v3, which found no cbLTC liquidity |
| LitVM Liteforge (4441) | Launchpad | [`0x39D104b3258B6A18c5d5d967CDA182Ded20Bef7F`](https://explorer.testnet.liteforge.zeeve.net/address/0x39D104b3258B6A18c5d5d967CDA182Ded20Bef7F) — **v11** rehearsal pad, deployed 2026-10-04 at block 57,741,789 with `script/DeployLitVM.s.sol`: quoted in native zkLTC, opened with a 0.05 zkLTC virtual reserve (a curve raised 0.16 zkLTC to graduate, so graduations could be rehearsed on faucet money); from 2026-10-10 a coin created on it opens with **0.9375 zkLTC** of virtual reserve and raises **3 zkLTC** to graduate (`setQuoteAsset(0, 9.375e17)`, the deployer's call; the coins created before keep their 0.05; the mainnet pad will open with its own figure), owned by the deployer (a rehearsal pad); `UniV2Migrator` v2 [`0xD45e4011Dae718aAF95DB5BdCA8e7Ee3ca8F413F`](https://explorer.testnet.liteforge.zeeve.net/address/0xD45e4011Dae718aAF95DB5BdCA8e7Ee3ca8F413F) on Lester Labs' Uniswap v2 (router `0xD56a623890b083d876D47c3b1c5343b7f983FA62`); both verified on the Caldera Blockscout on 2026-10-06 (`contracts/verify/liteforge-v11/`). Season 0 of the points runs on it, and the Base → LitVM migration was rehearsed into it on 2026-10-05 (`rehearse-liteforge.sh`, scale 1:1000, ALL PASS): Notus's twin [`0x616e…3e99`](https://explorer.testnet.liteforge.zeeve.net/address/0x616e01ca4370433aE7690d0A5EF891ddbb553e99) and Lester's [`0x0d81…aC09`](https://explorer.testnet.liteforge.zeeve.net/address/0x0d8144Ac2Fb62132786fe9671446e583385aaC09), same holders, same price. Rehearsed again on 2026-10-09, with Notus graduated on Base, into a second v11 rehearsal pad [`0x0CF2207D3260BF737671a6855769358701E7873f`](https://explorer.testnet.liteforge.zeeve.net/address/0x0CF2207D3260BF737671a6855769358701E7873f) (deploy block 59,320,583; `UniV2Migrator` v2 [`0x072a…5254`](https://explorer.testnet.liteforge.zeeve.net/address/0x072a77dC2a770504A1DA17e2fB6814C9cFf85254)): ALL PASS, 64 Notus holders with their pool at the frozen price, 10 Lester holders on the curve — twins [`0x0fFe…05BD`](https://explorer.testnet.liteforge.zeeve.net/address/0x0fFe2C4E267b679f0d42292a5168a1e8507305BD) and [`0x24c5…A7C3`](https://explorer.testnet.liteforge.zeeve.net/address/0x24c57dF9802285a148E7074278C00ce1ddA3A7C3). Each pad holds the root of the snapshot it took, so the next rehearsal takes a fresh pad (run the script without `TARGET`). Parked: the v9 rehearsal pad [`0xcaB7…42EF`](https://explorer.testnet.liteforge.zeeve.net/address/0xcaB79e85BfC71C30E5BA65d35e1a2e2D909C42EF) (deploy block 56,991,201, Notus's twin [`0xFe23…eCdF`](https://explorer.testnet.liteforge.zeeve.net/address/0xFe236B0F050b93E3679fD96a659Adf53CF64eCdF) migrated from Base at scale 1:100 with the v1 migrator `0x9232…db1b`), the v7.7 pad [`0x4D3C…4025`](https://explorer.testnet.liteforge.zeeve.net/address/0x4D3C63F873bc2aC79E529C8003321d60643a4025) (litecat and zass, the Litecoin ledger rehearsal, `UniV2Migrator` `0xE34b…1776`), the v7.6 pad `0xcdF1…6725`, the v7.5 pad `0x2cF3…9580` |
| LitVM Liteforge (4441) | TimelockController | [`0xFaFc00D9f9cD8A82874D05dFd17D6230dB320C87`](https://explorer.testnet.liteforge.zeeve.net/address/0xFaFc00D9f9cD8A82874D05dFd17D6230dB320C87) — owns an older, parked pad: the v7.7 `0x4D3C…4025` (listed above), since block 56,260,690; not the v11 rehearsal pad above, which the deployer owns. A 10-minute delay for rehearsals on the testnet (a LitVM mainnet pad's timelock takes `DeployTimelock.s.sol`'s 48-hour default); proposer `0x707f…9A02`, anyone executes what is ready |

### Governance

A pad's owner is meant to be a `TimelockController` (OpenZeppelin): every owner
call — the launchpad's fee (for coins created afterwards), treasury,
migrator, quote assets, taxed pools, the migration operator, the freeze and
`migrateOut`, the ledger migration — is scheduled first and can only run
after the delay, so any change is visible on chain before it takes effect.
The proposer may schedule and cancel; anyone may execute an operation once
it is ready. Base v12's timelock (`0xe28f…6f76`, Deployments) was deployed
inside `contracts/script/DeployBase.s.sol`, in the same run as the pad, with
a 24-hour delay, the deployer (`0x707f…9A02`) as proposer and the open
executor role; it owns the pad from its first block. On 2026-10-12 a
scheduled operation handed both roles to a Safe 2-of-3
(`0x934A…d8F4`: three owners on three devices, two signatures for anything)
and revoked the deployer's, so the key on the VPS alone can no longer
schedule or cancel anything on the pad; it still executes what is ready
(`contracts/script/ops/timelock.sh`), and the Safe prepares its operations
with `timelock.sh safe-calldata`.
`contracts/script/DeployLitVM.s.sol` does the same for a LitVM pad (a 48-hour
delay by default, `PROPOSER` the Safe), so the mainnet pad is the timelock's
from its first block; the migration day needs no owner call, the operator
delivering only what the committed snapshot proves (`MIGRATION.md`).
`contracts/script/DeployTimelock.s.sol` deploys a timelock on its own and
hands it an existing pad (`LAUNCHPAD`). The migration script speaks the timelock's language
(`MODE=schedule`, then `MODE=execute`). On Liteforge the pad the site uses
(`0x39D1…ef7F`, a v11 rehearsal pad) is owned by the deployer; the timelock
there (`0xFaFc…0C87`, 10 minutes) owns an older, parked pad (v7.7). A pad no
timelock owns is the deployer key's. The migration of the Base pad's coins
to LitVM mainnet, step by step: [`MIGRATION.md`](MIGRATION.md).

The owner's side of it lives in `ops/` ([`ops/README.md`](ops/README.md)):
the watch, a read-only process on the VPS that reports on Telegram every
operation scheduled, executed or cancelled on the Base timelocks (decoded to
the call it makes), every role change, the pads' owner-only events, a deploy
of the site and the pad's address gone from it, and cbLTC that left a pad's
books with no claim to explain it (each pad's balance against its reserves,
pots and creator fees, read every pass); and
`contracts/script/ops/harvest.sh`, the keeper that harvests every graduated
coin's pool fees a slice every five minutes until the buckets are empty
(`--watch` for the notice before a freeze); `contracts/script/ops/cashback.sh`, the
report of the holder cashback nobody claimed on a coin and, on a pad that has
`claimCashbackFor`, the weekly push that sends it; `contracts/script/ops/migrator.sh`, a new
`UniV2Migrator` for the pad: deployed, its Standard JSON input for Basescan
written, verified, read back (the pad takes it through the timelock, from
the Safe: `timelock.sh safe-calldata set-migrator`); `contracts/script/ops/zap.sh`,
the same for a `SlipstreamZapRouter` (no timelock: the pad does not know its
zap, the site points at the new one in `web/lib/config.ts`, `ZAP_ROUTER` and
`POOL_ZAP`); `contracts/script/ops/timelock.sh`, the owner's timelock operations (a Safe
made proposer, the deployer's key revoked, a new treasury), each scheduled
now and executable by anyone after the delay.

Points and referrals, a season-based record of every wallet's contribution
derived from the pad's events off-chain (20 points per LTC traded, bonuses on
graduations, invite links), come with LitVM and are rehearsed on its Liteforge
testnet first; the design, and the other features that come with LitVM, are in
[`POINTS.md`](POINTS.md). A sprint is a week with a board of its own on top
of the same facts, pool trades included, with a daily cap, a ranking that
settles ties and a draw by a block's hash (`web/lib/points/sprint.ts`, the
Sprint section of the points page, `points/sprint-winners.ts`): the first,
the Notus Event, runs on Liteforge from block 76,476,000.

## Multichain

The app has a chain switcher in the header. It offers **Base** (chain 8453,
RPC `https://mainnet.base.org`, explorer `https://base.blockscout.com`, gas in
ETH), where every coin is quoted in cbLTC, and LitVM Liteforge
(`VISIBLE_CHAINS` in `web/lib/config.ts` lists what the menu shows; Base is
the default chain; the two earlier chains stay defined there, out of the menu).
LitVM (chain 4441, RPC `https://rpc.testnet.liteforge.zeeve.net`,
explorer `https://explorer.testnet.liteforge.zeeve.net`, gas in zkLTC) is Litecoin's
EVM layer 2: when LitVM mainnet goes live, the Base pad's coins migrate
there — same holders, same price, each coin's pool moved to a DEX — see
[`MIGRATION.md`](MIGRATION.md). The
mainnet pad opens its zkLTC curves with the same virtual reserve as Base's
cbLTC ones — 50 from v12 on (160 zkLTC raised to graduate; v11 opened with
60, decided 2026-10-05, 192 to graduate); the Liteforge rehearsal pad runs
at 0.05 so that graduations can be tried on faucet money.
Per-chain launchpad addresses live in `web/lib/config.ts` (`LAUNCHPAD_ADDRESS`);
chains without a deployment show a notice and disable trading. Base is a
mainnet: using it costs real ETH, and the contracts have had no formal audit
(two independent security reviews and their findings' status:
[`SECURITY.md`](SECURITY.md); the report of 2026-10-12 is served by the site
from `web/public/security/`) — trade accordingly.

## Commands

```bash
cd contracts
forge test                       # incl. the fee model, the freeze, a cashback-solvency fuzz, the cashback push and the ledger-migration suite
script/rehearse-local.sh         # the migration to another chain, end to end on anvil
node script/pool-probe.mjs --rpc <nodes> --launchpad <pad> --from-block <deploy block>   # a graduated coin's pool: what went in, what it holds, every swap since
# fork tests against live contracts: RUN_FORK_LIVE=true forge test --match-contract Live
# the Base v10 stack end to end on a fork — zap, graduation, the Uniswap pool, trading on it: RUN_FORK_LIVE=true forge test --match-contract LiveBase -vv
```

```bash
cd web && npm ci --ignore-scripts && npm run dev   # frontend at http://localhost:3000 (web/.npmrc: exact versions, no lifecycle script)
```

Signing: the deployer key lives in a Foundry keystore encrypted with a password
(`cast wallet import notus --interactive`, once per machine), never in a file in
clear: every `forge script` and `cast send` takes `--account notus` and asks for
the password. A Base deploy, step by step, is in
[`LAUNCH-BASE-V12.md`](LAUNCH-BASE-V12.md):

```bash
cd contracts && source .env && forge script script/DeployBase.s.sol --rpc-url base --account notus --broadcast
```

## Earlier deployments

Before Base the same contracts ran on two other chains, with `Deploy.s.sol`
and the adapters now in `contracts/legacy/`; the site no longer offers either,
but `web/lib/config.ts` still defines them and the contracts are where they
were. GIWA Sepolia (testnet, chain 91342): Launchpad v7.1
[`0x8E1a…fBeFD`](https://sepolia-explorer.giwa.io/address/0x8E1a1308E3b176528Ee9278d7a531F185F9fBeFD),
the first deploy, 2026-07-27. Robinhood Chain (mainnet, chain 4663):
Launchpad v7.4
[`0x4A84…001c`](https://robinhoodchain.blockscout.com/address/0x4A84c7B0dc45a473eA67f56617BC5903CA2c001c)
with 64 quote assets (tokenized stocks and ETFs, and four synthetic
pre-markets created with `createPreMarket`), `NotusV4Hook`
[`0x11E9…20cC`](https://robinhoodchain.blockscout.com/address/0x11E98A9d691B8730990d9bE1da9CD012f4e320cC)
and `ZapRouter`
[`0xfd0C…a7B5`](https://robinhoodchain.blockscout.com/address/0xfd0C942E3DB34672715B862A8e19838bC9EDa7B5).

Before the contracts, Notus was a ledger without them: on Litecoin itself,
one desk address with the instructions in OP_RETURN memos, and on Zcash
testnet, the same idea in encrypted memos. Both are parked in
[`parked/`](parked/README.md), kept for the record, not served, built or run.
