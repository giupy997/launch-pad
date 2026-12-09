import { defineChain } from "viem";
import { base, mainnet, sepolia } from "viem/chains";
import { cookieStorage, createConfig, createStorage, fallback, http, injected } from "wagmi";
import { walletConnect } from "wagmi/connectors";
import type { PadVersion } from "./abi";
import { LITEFORGE_EXPLORER, LITEFORGE_RPC } from "./points/endpoints";

export const giwaSepolia = defineChain({
  id: 91342,
  name: "GIWA Sepolia",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://sepolia-rpc.giwa.io"] },
  },
  blockExplorers: {
    default: { name: "GIWA Explorer", url: "https://sepolia-explorer.giwa.io" },
  },
  contracts: {
    multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" },
  },
  testnet: true,
});

export const robinhood = defineChain({
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://rpc.mainnet.chain.robinhood.com"] },
  },
  blockExplorers: {
    default: {
      name: "Robinhood Explorer",
      url: "https://robinhoodchain.blockscout.com",
    },
  },
  contracts: {
    multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" },
  },
});

/** LitVM — Litecoin's EVM layer 2 (Arbitrum Orbit), Liteforge testnet. Gas
 *  and quote asset is zkLTC (bridged LTC). No multicall3 entry, on purpose:
 *  Multicall3 is deployed there, but the node serves an aggregate far worse
 *  than the single reads it replaces. Tried on 2026-11-06 (fbac39d, 1de112f,
 *  04afe1b): aggregates of the pad's 358 coins took 20 to 37 s each, the one
 *  of every coin's metadata failed whole, and on a browser's one HTTP/2
 *  connection the requests queued until they timed out; the explore page,
 *  which had loaded slowly on single reads, did not load at all. Without the
 *  entry wagmi sends each read as a call of its own, thirty to a request. */
export const litvmTestnet = defineChain({
  id: 4441,
  name: "LitVM Liteforge",
  nativeCurrency: { name: "zkLTC", symbol: "zkLTC", decimals: 18 },
  rpcUrls: {
    default: { http: [LITEFORGE_RPC] },
  },
  blockExplorers: {
    default: { name: "Liteforge Explorer", url: LITEFORGE_EXPLORER },
  },
  testnet: true,
});

export { sepolia, mainnet, base };

// Chains the app runs on (shown in the chain switcher).
/** Every EVM chain the app is wired for (addresses, quote assets, deploy blocks). */
export const APP_CHAINS = [base, giwaSepolia, robinhood, litvmTestnet] as const;
/** The chains the site offers: Base, where every coin is quoted in cbLTC,
 *  and LitVM's Liteforge testnet. GIWA and Robinhood stay wired above but
 *  out of the menu, one line to bring back. */
export const VISIBLE_CHAINS = [base, litvmTestnet] as const;
export const DEFAULT_CHAIN = base;

/** What the menu calls a chain when not its own name: Base goes by its quote
 *  asset, cbLTC, with cbLTC's logo — the coins live in cbLTC, and Base's own
 *  brand stays out of the way. */
export const CHAIN_LABEL: Record<number, string> = { [base.id]: "cbLTC" };

/** Seconds a block takes, to turn a freeze block into a time and a trade's
 *  block into its age. Measured, and not for ever: Base made a block every
 *  2 s until block 53,556,119 (2026-11-05 17:59:45 UTC) and one every 0.2 s
 *  from the next; /api/health compares the configured pace with the chain's. */
export const BLOCK_SECONDS: Record<number, number> = { [base.id]: 0.2, [litvmTestnet.id]: 0.25 }; // Liteforge: ~4 blocks a second, measured
/** Where a chain's coins go when the pad freezes for its migration (v8 pads
 *  and on): what the frozen notice names. Base's v11 coins move to the v12
 *  pad on Base first; the LitVM move comes after that, from v12. */
export const MIGRATION_TARGET: Record<number, string> = { [base.id]: "LitVM mainnet" };

// One address per chain: add future deployments here (multichain).
export const LAUNCHPAD_ADDRESS: Record<number, `0x${string}` | undefined> = {
  // v12 quoted in cbLTC (50 virtual: 160 to graduate), deploy block 52,397,620, owned by the timelock 0xe28f446D3a1DB105F8F9b34A65474E1F6d256f76
  // (24 h; proposer the Safe 2-of-3 0x934A…d8F4 since 2026-10-12); fees on the pool after graduation, sold by anyone's harvest through the pad's
  // migrator, UniV2Migrator v5 0x60070f76f885616D675305624497ed0797303434 since 2026-10-15 (a coin keeps the migrator it graduated through: v3
  // 0x6f33…40B3 and v4 0xaB95…fEf1 before it, no coin graduated on either); the migration module 0x0F41…B2a2 behind the pad's fallback; zap below.
  // The v11 pad 0xEfbB…b5f4 keeps running with its coins, reachable on the explorer and Uniswap, not from the site; the v9 pad 0xcaB7…42EF (its pools taken), the
  // v10 pad 0xDd48…74C1 (never used) and the first v12 stack 0x2729…C5CF (a timelock nobody can drive) are retired (README).
  [base.id]: "0x23231924281B34Bb28F10D854DB8D2DcBd7F78c5",
  [giwaSepolia.id]: "0x8E1a1308E3b176528Ee9278d7a531F185F9fBeFD",
  [robinhood.id]: "0x4A84c7B0dc45a473eA67f56617BC5903CA2c001c", // v7.4
  // v11 rehearsal pad quoted in native zkLTC: opened with a 0.05 zkLTC virtual reserve (0.16 zkLTC to graduate), raised
  // on 2026-10-10 to 0.9375 zkLTC for the coins created since (3 zkLTC to graduate); UniV2Migrator v2 0xD45e4011Dae718aAF95DB5BdCA8e7Ee3ca8F413F → Lester Labs' v2 router; deploy block 57,741,789. Parked: the v9
  // rehearsal pad 0xcaB7…42EF (Notus's twin migrated from Base at 1:100, with the v1 migrator), the v7.x pads.
  [litvmTestnet.id]: "0x39D104b3258B6A18c5d5d967CDA182Ded20Bef7F",
};

// Launchpad deployment blocks: where on-chain event scans start.
/** Coins the site does not list: withdrawn by their creator (a false start,
 *  relaunched under the same name). They stay on the chain, their page stays
 *  reachable by link with a notice, holders can still sell on the curve. */
export const HIDDEN_TOKENS: Record<number, `0x${string}`[]> = {
  [base.id]: [
    // the first Notus of 2026-10-24 (block 53,034,881), the owner's candidate not
    // taken; the second one (0x4CFC…0fE5, block 53,043,585) is listed since 2026-10-25
    "0xf679e4b6058e2C8678BCDee9e17292907250132e",
  ],
};
export function isHiddenToken(chainId: number, token: string): boolean {
  return (HIDDEN_TOKENS[chainId] ?? []).some((t) => t.toLowerCase() === token.toLowerCase());
}

/** The project's own coins, by address: Notus and Lester once the owner creates
 *  them on the pad (none on Base yet; the owner writes each address here at the
 *  launch). The pad keeps no ticker unique, so any coin may call itself NOTUS:
 *  the site marks these "Official" on the explore page and on the coin's page,
 *  and marks nothing else (SECURITY.md L-06). */
export const OFFICIAL_TOKENS: Record<number, `0x${string}`[]> = {
  [base.id]: [],
};
export function isOfficialToken(chainId: number, token: string): boolean {
  return (OFFICIAL_TOKENS[chainId] ?? []).some((t) => t.toLowerCase() === token.toLowerCase());
}

export const LAUNCHPAD_DEPLOY_BLOCK: Record<number, bigint> = {
  [base.id]: 52_397_620n, // v12
  [giwaSepolia.id]: 31_997_798n, // v7.1
  [robinhood.id]: 61_447_720n, // v7.4
  [litvmTestnet.id]: 57_741_789n, // the v11 rehearsal pad (the v9 one, block 56_991_201, and the v7.x pads are parked)
};

/** Which launchpad generation a chain's live pad is, by config rather than by
 *  probing the chain: it picks the ABI (padAbiFor in lib/abi.ts) and the reads
 *  that exist on one generation only (feeConfig's seventh field, taxTreasury
 *  and taxPot on 12; creatorFeeShareBps and holderCashbackBps on 11). The
 *  older pads (GIWA v7.1, Robinhood v7.4) are read with the v11 ABI as before.
 *  Base and Liteforge both become 12 when their v12 pads are live: the switch
 *  is one line here at the v12 launch (LAUNCH-BASE-V12.md), no code. */
export const PAD_VERSION: Record<number, PadVersion> = {
  [base.id]: 12, // since 2026-10-09 (LAUNCH-BASE-V12.md)
  [giwaSepolia.id]: 11,
  [robinhood.id]: 11,
  [litvmTestnet.id]: 11,
};

// Quote assets offered at launch per chain. address null = native ETH.
// To add one (e.g. a tokenized stock): owner must also enable it on-chain
// with setQuoteAsset(asset, virtualReserve).
/** native = the chain's gas token · stock/etf = official Robinhood tokenized
 *  RWAs · preipo = official token of a private company (SPCX) · premarket =
 *  Notus synthetic pre-market (createPreMarket): a transferable launch token
 *  on its own ETH curve, whitelisted as a quote asset from day one, pure
 *  community price discovery with no equity or backing. */
/** crypto = a wrapped crypto asset with a market of its own (cbLTC on Base). */
export type QuoteAssetKind = "native" | "stable" | "crypto" | "stock" | "etf" | "preipo" | "premarket";

export type QuoteAssetInfo = {
  address: `0x${string}` | null;
  symbol: string;
  /** Full asset name, shown in the pair picker (e.g. "SPDR Gold Shares"). */
  name?: string;
  decimals: number;
  kind: QuoteAssetKind;
  /** The hops of the ETH zap route from WETH, one 3-byte value per pool:
   *  [f1] = WETH -f1-> asset · [f1, f2] = WETH -f1-> via -f2-> asset. On a
   *  Uniswap-v3-style router the value is the pool's fee (500 = 0.05%); on
   *  Aerodrome Slipstream it is the pool's tick spacing (200 for CL200).
   *  Measured from live pool liquidity. Omitted = no ETH pool route; for
   *  premarket assets ETH still zaps through their own curve instead. */
  zapFees?: number[];
  /** The middle token of a two-hop zap route (WETH → via → asset); the chain's USDG when omitted. */
  zapVia?: `0x${string}`;
  /** The asset's logo, a path under /public or a URL; RWAs take Robinhood's CDN when omitted. */
  logo?: string;
};

export const PRE_IPO_DISCLAIMER =
  "Synthetic community pre-market: price discovery only. No equity, no backing, no affiliation with the company.";
export const QUOTE_ASSETS: Record<number, QuoteAssetInfo[]> = {
  // Base: every coin is quoted in cbLTC — Coinbase Wrapped LTC, one LTC in
  // Coinbase custody per token (public proof of reserves), 8 decimals. ETH
  // buys zap through Aerodrome Slipstream's cbLTC/WETH pool (tick spacing
  // 200, 0.25%): measured 2026-09-30 at 0.4–0.5% under spot from 0.01 to
  // 0.5 ETH, while PancakeSwap's cbLTC pools were empty.
  [base.id]: [
    { address: "0xcb17C9Db87B595717C857a08468793f5bAb6445F", symbol: "cbLTC", name: "Coinbase Wrapped LTC", decimals: 8, kind: "crypto", logo: "/chains/litecoin.svg", zapFees: [200] },
  ],
  [giwaSepolia.id]: [{ address: null, symbol: "ETH", decimals: 18, kind: "native" }],
  [litvmTestnet.id]: [{ address: null, symbol: "zkLTC", decimals: 18, kind: "native" }],
  [robinhood.id]: [
    { address: null, symbol: "ETH", decimals: 18, kind: "native" },
    { address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", symbol: "USDG", name: "Global Dollar", decimals: 6, kind: "stable", zapFees: [500] },
    // Notus synthetic pre-markets (createPreMarket): transferable from day
    // one, rewards fee mode, whitelisted as quote assets on creation. ETH
    // buys route through their own curve (ZapRouter.zapBuyCurve) while it is
    // open; once a pre-market graduates into its Uniswap v4 pool the curve
    // zap stops and paired tokens are bought with the pre-market directly.
    { address: "0x87F5D45737bb5A80Cb6cdcA6732d42c5991156e9", symbol: "OPENAI", name: "OpenAI Pre-Market", decimals: 18, kind: "premarket" },
    { address: "0xb9DbeEB586e246919f16d322F53b64c60f1d31F3", symbol: "ANTHRO", name: "Anthropic Pre-Market", decimals: 18, kind: "premarket" },
    { address: "0x771d56D235c0dE30c81503406cDd0f1d409B645c", symbol: "XAI", name: "xAI Pre-Market", decimals: 18, kind: "premarket" },
    { address: "0xa4a6877e02AD9A773DCF58d702B3c773139F788b", symbol: "STRIPE", name: "Stripe Pre-Market", decimals: 18, kind: "premarket" },
    { address: "0x4a0E65A3EcceC6dBe60AE065F2e7bb85Fae35eEa", symbol: "SPCX", name: "SpaceX", decimals: 18, kind: "preipo", zapFees: [500] },
    { address: "0xC9a981FEE1F9DEc688bb123ccDeCc63D0deBFC4e", symbol: "GLD", name: "SPDR Gold Shares", decimals: 18, kind: "etf", zapFees: [10000] },
    { address: "0xD5f3879160bc7c32ebb4dC785F8a4F505888de68", symbol: "QQQ", name: "Invesco QQQ", decimals: 18, kind: "etf", zapFees: [3000] },
    { address: "0x92FD66527192E3e61d4DDd13322Aa222DE86F9B5", symbol: "SGOV", name: "iShares 0-3M Treasury Bond", decimals: 18, kind: "etf", zapFees: [10000] },
    { address: "0x411eFb0E7f985935DAec3D4C3ebaEa0d0AD7D89f", symbol: "SLV", name: "iShares Silver Trust", decimals: 18, kind: "etf", zapFees: [3000] },
    { address: "0x117cc2133c37B721F49dE2A7a74833232B3B4C0C", symbol: "SPY", name: "SPDR S&P 500 ETF", decimals: 18, kind: "etf", zapFees: [500] },
    { address: "0xa30FA36Db767ad9eD3f7a60fC79526fB4d56D344", symbol: "USO", name: "United States Oil Fund", decimals: 18, kind: "etf", zapFees: [500, 3000] },
    { address: "0x15Cd20759CE7F3285c29A319dE2D1A2e098c6f43", symbol: "XLK", name: "Technology Select Sector SPDR", decimals: 18, kind: "etf" },
    { address: "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9", symbol: "AAPL", name: "Apple", decimals: 18, kind: "stock", zapFees: [500] },
    { address: "0x05a3d1Cd21d0C88145E82600E62e7E496e0F222B", symbol: "AMC", name: "AMC Entertainment", decimals: 18, kind: "stock", zapFees: [10000] },
    { address: "0x86923f96303D656E4aa86D9d42D1e57ad2023fdC", symbol: "AMD", name: "Advanced Micro Devices", decimals: 18, kind: "stock", zapFees: [3000] },
    { address: "0x12f190a9F9d7D37a250758b26824B97CE941bF54", symbol: "AMZN", name: "Amazon", decimals: 18, kind: "stock", zapFees: [500, 3000] },
    { address: "0x47F93d52cBeC7C6D2CfC080e154002370a60dAEA", symbol: "ASML", name: "ASML Holding", decimals: 18, kind: "stock", zapFees: [500, 10000] },
    { address: "0x4D21483a44Bf67a86b77E3dA301411880797D452", symbol: "BA", name: "Boeing", decimals: 18, kind: "stock", zapFees: [500, 3000] },
    { address: "0xad25Ac6C84D497db898fa1E8387bf6Af3532a1c4", symbol: "BABA", name: "Alibaba", decimals: 18, kind: "stock", zapFees: [500, 3000] },
    { address: "0x48E39E56aCdbA37b09020C0b734A613C9a2f100A", symbol: "BB", name: "BlackBerry", decimals: 18, kind: "stock", zapFees: [10000] },
    { address: "0x822CC93fFD030293E9842c30BBD678F530701867", symbol: "BE", name: "Bloom Energy", decimals: 18, kind: "stock", zapFees: [3000] },
    { address: "0x9651342CeA770aE9a2969Ba2A52611523146aef9", symbol: "CCL", name: "Carnival", decimals: 18, kind: "stock", zapFees: [500, 10000] },
    { address: "0x6330D8C3178a418788dF01a47479c0ce7CCF450b", symbol: "COIN", name: "Coinbase", decimals: 18, kind: "stock", zapFees: [3000] },
    { address: "0x4EA005168D7F09a7A0Ba9D1DEf21a479950E44C2", symbol: "COST", name: "Costco", decimals: 18, kind: "stock", zapFees: [10000] },
    { address: "0xdF0992E440dD0be65BD8439b609d6D4366bf1CB5", symbol: "CRCL", name: "Circle", decimals: 18, kind: "stock", zapFees: [10000] },
    { address: "0x5f10A1C971B69e47e059e1dC91901B59b3fB49C3", symbol: "CRWV", name: "CoreWeave", decimals: 18, kind: "stock" },
    { address: "0x941AE714EC6D8130c7B75d67160Ca08f1e7d11Dd", symbol: "DELL", name: "Dell", decimals: 18, kind: "stock", zapFees: [500, 10000] },
    { address: "0x1D11f0496982706C5e14A514D4E79F2e6BdE4516", symbol: "DJT", name: "Trump Media", decimals: 18, kind: "stock", zapFees: [3000] },
    { address: "0x25C288E6D899b9BC30160965aD9644c67e73bE0C", symbol: "F", name: "Ford Motor", decimals: 18, kind: "stock", zapFees: [500, 3000] },
    { address: "0x41F4267525a8AFf329540eF24fD83d9044758B33", symbol: "FIG", name: "Figma", decimals: 18, kind: "stock", zapFees: [500, 3000] },
    { address: "0x1b0E319c6A659F002271B69dB8A7df2F911c153E", symbol: "GME", name: "GameStop", decimals: 18, kind: "stock", zapFees: [500] },
    { address: "0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3", symbol: "GOOGL", name: "Alphabet", decimals: 18, kind: "stock", zapFees: [100] },
    { address: "0xCceE82fE024c36fA15E1005edE3E9e4787e23D09", symbol: "HIMS", name: "Hims & Hers", decimals: 18, kind: "stock", zapFees: [10000] },
    { address: "0x980dcf6766FA79f5Cf0c4AAdb3ab477ff15a9619", symbol: "IBM", name: "IBM", decimals: 18, kind: "stock", zapFees: [500, 3000] },
    { address: "0xc72b96e0E48ecd4DC75E1e45396e26300BC39681", symbol: "INTC", name: "Intel", decimals: 18, kind: "stock", zapFees: [3000] },
    { address: "0x03DfbBE0AC4E7bCDaFd08eD41A400326B77D8c80", symbol: "JNJ", name: "Johnson & Johnson", decimals: 18, kind: "stock", zapFees: [500, 3000] },
    { address: "0x8005d266423c7ea827372c9c864491e5786600ea", symbol: "LLY", name: "Eli Lilly", decimals: 18, kind: "stock", zapFees: [3000] },
    { address: "0x329fcACEb9AD6F9580DD5F643fed0646900D043c", symbol: "LMT", name: "Lockheed Martin", decimals: 18, kind: "stock" },
    { address: "0x4e62068525Ab11FE768e29dfD00ef909B9803016", symbol: "LULU", name: "Lululemon", decimals: 18, kind: "stock", zapFees: [500, 3000] },
    { address: "0xc0D6457C16Cc70d6790Dd43521C899C87ce02f35", symbol: "META", name: "Meta", decimals: 18, kind: "stock", zapFees: [3000] },
    { address: "0x43B07D15cE533bEc5476d70C22a78a1B2B662155", symbol: "MRNA", name: "Moderna", decimals: 18, kind: "stock", zapFees: [500, 10000] },
    { address: "0xe93237C50D904957Cf27E7B1133b510C669c2e74", symbol: "MSFT", name: "Microsoft", decimals: 18, kind: "stock", zapFees: [500, 3000] },
    { address: "0xec262a75e413fAfD0dF80480274532C79D42da09", symbol: "MSTR", name: "Strategy", decimals: 18, kind: "stock", zapFees: [10000] },
    { address: "0xfF080c8ce2E5feadaCa0Da81314Ae59D232d4afD", symbol: "MU", name: "Micron", decimals: 18, kind: "stock", zapFees: [10000] },
    { address: "0x9D9c6684F596F66a64C030B93A886D51Fd4D7931", symbol: "NBIS", name: "Nebius Group", decimals: 18, kind: "stock" },
    { address: "0x116F00968269B7bfbaD4109cE591d6E74c0601d4", symbol: "NET", name: "Cloudflare", decimals: 18, kind: "stock", zapFees: [500, 10000] },
    { address: "0xE0444EF8BF4eD74f74FD73686e2ddF4C1c5591E8", symbol: "NFLX", name: "Netflix", decimals: 18, kind: "stock", zapFees: [500, 3000] },
    { address: "0x408c14038a04f7bD235329E26d2bf569ee20e250", symbol: "NU", name: "Nu Holdings", decimals: 18, kind: "stock", zapFees: [500, 10000] },
    { address: "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC", symbol: "NVDA", name: "NVIDIA", decimals: 18, kind: "stock", zapFees: [500] },
    { address: "0xb0992820E760d836549ba69BC7598b4af75dEE03", symbol: "ORCL", name: "Oracle", decimals: 18, kind: "stock" },
    { address: "0x7066A64c24e4206CD62E83bf198c1E7EB361F51e", symbol: "PFE", name: "Pfizer", decimals: 18, kind: "stock", zapFees: [500, 3000] },
    { address: "0x894E1EC2D74FFE5AEF8Dc8A9e84686acCB964F2A", symbol: "PLTR", name: "Palantir", decimals: 18, kind: "stock", zapFees: [500, 3000] },
    { address: "0x59818904ab4cE163b3cE4FfB64f2D6Ca02c434B4", symbol: "QUBT", name: "Quantum Computing", decimals: 18, kind: "stock", zapFees: [10000] },
    { address: "0xF0C4BF4C582cb3836e98394b1d4e7B7281101bE8", symbol: "RBLX", name: "Roblox", decimals: 18, kind: "stock", zapFees: [3000] },
    { address: "0x05b37Fb53A299a1b874A619e1c4C404D52C36F4C", symbol: "RDDT", name: "Reddit", decimals: 18, kind: "stock", zapFees: [10000] },
    { address: "0xB1BF26c1D20ff267A4f93550d1E0d06ac40a114B", symbol: "RIVN", name: "Rivian", decimals: 18, kind: "stock", zapFees: [500, 10000] },
    { address: "0xF53F66751B1Eff985311b693531E3290F600c410", symbol: "SHOP", name: "Shopify", decimals: 18, kind: "stock", zapFees: [500, 10000] },
    { address: "0x84CAb63bc87912E71ad199ff14A0bA45de68FeF8", symbol: "SKHY", name: "SK hynix", decimals: 18, kind: "stock", zapFees: [10000] },
    { address: "0xF6589F11Bc40b669e584073F428B05562F568733", symbol: "SNAP", name: "Snap", decimals: 18, kind: "stock", zapFees: [10000] },
    { address: "0xB90A19fF0Af67f7779afF50A882A9CfF42446400", symbol: "SNDK", name: "SanDisk", decimals: 18, kind: "stock", zapFees: [3000] },
    { address: "0xBa0CAB75495255d0cB58E22B648bFED4ECD1F47E", symbol: "SNOW", name: "Snowflake", decimals: 18, kind: "stock", zapFees: [500, 3000] },
    { address: "0x98E75885157C80992A8D41b696D8c9C6Fb30A926", symbol: "SOFI", name: "SoFi Technologies", decimals: 18, kind: "stock" },
    { address: "0x322F0929c4625eD5bAd873c95208D54E1c003b2d", symbol: "TSLA", name: "Tesla", decimals: 18, kind: "stock", zapFees: [3000] },
    { address: "0x58FfE4a942d3885bAa22D7520691F611EF09e7AA", symbol: "TSM", name: "Taiwan Semiconductor", decimals: 18, kind: "stock", zapFees: [3000] },
    { address: "0x5e81213613b6B86EaB4c6c50d718d34359459786", symbol: "TTWO", name: "Take-Two Interactive", decimals: 18, kind: "stock", zapFees: [10000] },
    { address: "0xf23250dac154D05Bb671CB0d0eBEf3c635c79CE2", symbol: "UPS", name: "UPS", decimals: 18, kind: "stock", zapFees: [500, 10000] },
    { address: "0xd917B029C761D264c6A312BBbcDA868658eF86a6", symbol: "USAR", name: "USA Rare Earth", decimals: 18, kind: "stock", zapFees: [500, 3000] },
  ],
};

/** Official Robinhood logo for a tokenized RWA (deterministic CDN path).
 *  Notus pre-markets have no CDN logo and fall back to their on-chain one. */
export function rwaLogo(asset: QuoteAssetInfo): string | undefined {
  if (!asset.address || asset.kind === "premarket" || asset.kind === "native") return undefined;
  if (asset.kind === "stable" || asset.kind === "crypto") return undefined;
  return `https://cdn.robinhood.com/ncw_assets/logos/${asset.address.toLowerCase()}.png`;
}

// The DEX routers the site approves coins and quote to, per chain: a pool's
// router is read from the coin's migrator, which the pad's owner sets, so a
// migrator that named another contract would otherwise have every trader
// approve it without limit. A chain not listed here trusts the migrator's word.
export const POOL_ROUTERS: Partial<Record<number, readonly `0x${string}`[]>> = {
  [base.id]: ["0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24"], // Uniswap v2 Router02
};

// ETH-zap infrastructure: a router deployed per launchpad, and the quoter of
// the DEX it swaps on — Uniswap v3 on Robinhood; on Base, Aerodrome
// Slipstream, where cbLTC's liquidity is (SlipstreamZapRouter speaks that
// router's shape; both quoters answer QuoterV2's ABI).
export const ZAP_ROUTER: Record<number, `0x${string}` | undefined> = {
  [base.id]: "0x15045E01b6A38f40695EEa0BB31aE0342f7Ee810", // SlipstreamZapRouter → Aerodrome, for the v12 pad (the v11 pad's was 0x072a…5254)
  [robinhood.id]: "0xfd0C942E3DB34672715B862A8e19838bC9EDa7B5", // v7.4
};
/** The zap whose pool legs the site uses (zapPoolBuy, zapPoolSell: an ETH buy
 *  in a graduated coin's pool, a sale paid in ETH): the v2 zap, once deployed
 *  (`contracts/script/ops/zap.sh deploy`), the same address as ZAP_ROUTER then.
 *  Empty, the pool trades in the quote alone. */
export const POOL_ZAP: Record<number, `0x${string}` | undefined> = {
  [base.id]: undefined,
};
export const UNISWAP_QUOTER: Record<number, `0x${string}` | undefined> = {
  [base.id]: "0x254cF9E1E6e233aa1AC962CB9B05b2cfeAaE15b0", // Aerodrome Slipstream QuoterV2 (paths carry tick spacings)
  [robinhood.id]: "0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7",
};
export const WETH9: Record<number, `0x${string}` | undefined> = {
  [base.id]: "0x4200000000000000000000000000000000000006",
  [robinhood.id]: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
};
export const USDG: Record<number, `0x${string}` | undefined> = {
  [robinhood.id]: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
};

/** Where a graduated coin's pool trades, per chain: the DEX's swap page for
 *  the coin (the quote is null for a native curve) and a chart of its pair.
 *  Chains missing here show the pool on the explorer only. */
export const DEX_LINKS: Record<
  number,
  { name: string; swap: (token: `0x${string}`, quote: `0x${string}` | null) => string; chart?: (pair: `0x${string}`) => string } | undefined
> = {
  [base.id]: {
    name: "Uniswap",
    swap: (token, quote) => `https://app.uniswap.org/swap?chain=base&inputCurrency=${quote ?? "NATIVE"}&outputCurrency=${token}`,
    chart: (pair) => `https://dexscreener.com/base/${pair}`,
  },
  [litvmTestnet.id]: {
    name: "Lester Labs", // the Uniswap v2 the Liteforge pad graduates to; no deep link to a pair
    swap: () => "https://www.lester-labs.com/swap",
  },
};

// OP Stack standard bridge for GIWA Sepolia (on Ethereum Sepolia, L1).
// Sending plain ETH to it bridges to the same address on GIWA L2.
export const L1_STANDARD_BRIDGE: `0x${string}` =
  "0x77b2ffc0F57598cAe1DB76cb398059cF5d10A7E7";

// batch coalesces JSON-RPC requests fired in the same tick into a single
// HTTP call — with multicall batching below it cuts RPC round trips
// dramatically. batchSize is capped: public RPCs take seconds to answer a
// single mega-batch (e.g. 300 getBlock calls), while a few mid-size
// parallel requests come back in a fraction of the time.
const transport = () => http(undefined, { batch: { batchSize: 30, wait: 16 } });

/** Chains with more than one RPC: public nodes in turn, so a rate-limited or
 *  stalled endpoint costs a retry, not the page. publicnode first: the home's
 *  opening burst of reads (a few batches of thirty calls) got 429 from
 *  mainnet.base.org on a third of them, each a retry with a wait, where
 *  publicnode answered all of them. Every host here is also in the CSP
 *  (next.config.mjs). */
export const RPC_URLS: Record<number, string[]> = {
  [base.id]: ["https://base-rpc.publicnode.com", "https://mainnet.base.org", "https://base.drpc.org", "https://1rpc.io/base"],
};

/** The block range one eth_getLogs may cover on the chain's public nodes
 *  (mainnet.base.org: "limited to a 2,000 range"). The scan learns a smaller
 *  one from a refusal; chains missing here start from a guess. */
export const GETLOGS_CHUNK: Record<number, bigint> = { [base.id]: 1_999n, [litvmTestnet.id]: 1_999n }; // Liteforge's node: 2,000 at most, from 2026-11-12
/** Liteforge's reads: single calls, thirty to a request, as on every chain
 *  without a multicall, and thirty seconds to answer instead of viem's ten:
 *  the node took 9.5 s for one eth_call on 2026-11-06, and a request that is
 *  slow there is not one that failed (a timeout is asked again, which is one
 *  more request to a node already behind). */
const slowNodeTransport = () => http(undefined, { batch: { batchSize: 30, wait: 16 }, timeout: 30_000 });
const chainTransport = (chainId: number) => {
  const urls = RPC_URLS[chainId];
  return urls ? fallback(urls.map((u) => http(u, { batch: { batchSize: 30, wait: 16 } }))) : transport();
};

/** WalletConnect (mobile wallets, over a QR code or a deep link) needs a Reown
 *  Cloud project id (cloud.reown.com, free). Without one only wallets injected
 *  into the browser connect. */
export const WC_PROJECT_ID = process.env.NEXT_PUBLIC_WC_PROJECT_ID?.trim() || "";
const SITE = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || "https://notus-pad.fun";

// wagmi's cookie as this browser left it (the chain last chosen, the wallet last connected).
// createConfig resets its store to the first chain as it is made, and with a storage that
// reset is written out at once: the cookie said Base again before anything had read it, and
// a visitor on Liteforge with no wallet was back on Base at every reload. Read here, before
// the config exists, and written back right after it.
const WAGMI_COOKIE = "wagmi.store";
const cookieAsLeft = cookieStorage.getItem(WAGMI_COOKIE); // null on the server

export const config = createConfig({
  // Cookie-backed state + ssr: the server renders with the persisted chain,
  // so selection survives reloads without hydration mismatches.
  ssr: true,
  storage: createStorage({ storage: cookieStorage }),
  chains: [base, litvmTestnet, giwaSepolia, robinhood, sepolia, mainnet], // the first is the default before a wallet connects
  connectors: [
    injected(),
    ...(WC_PROJECT_ID
      ? [
          walletConnect({
            projectId: WC_PROJECT_ID,
            showQrModal: true,
            metadata: { name: "Notus", description: "Token launchpad on Base, quoted in cbLTC", url: SITE, icons: [`${SITE}/icon.png`] },
          }),
        ]
      : []),
  ],
  batch: { multicall: { wait: 16 } },
  transports: {
    [base.id]: chainTransport(base.id),
    [giwaSepolia.id]: transport(),
    [robinhood.id]: transport(),
    [litvmTestnet.id]: slowNodeTransport(),
    [sepolia.id]: transport(),
    [mainnet.id]: transport(),
  },
});
if (cookieAsLeft) cookieStorage.setItem(WAGMI_COOKIE, cookieAsLeft);
