# Notus ops — the watch and the timelock operations

Two tools for the owner, nothing the site or the contracts depend on.

## The watch (`ops/watch.mjs`)

One process on the VPS, read-only, that tells the owner on Telegram of
anything that could move the launchpad's money or change who controls it:

- **the Base timelocks** (v12 `0xe28f…6f76`, v11 `0xeDCe…9EB2`): every
  operation scheduled, executed or cancelled, decoded to the call it makes
  (`Launchpad v12 → setTreasury(0x…)`, `migrateOut(…)`, `grantRole(PROPOSER, …)`),
  with the time it becomes executable; every role granted or revoked; a change
  of the delay. A scheduled operation nobody knows of is the one way the pad's
  cbLTC can leave: the 24-hour delay is worth exactly as much as the chance of
  seeing it in time. An operation that becomes executable is said once more.
  A range of blocks is read from one node, its head and the logs in one
  batch, and believed only if that node has the blocks: the nodes behind a
  fallback lag each other, and one asked for blocks it does not have answers
  an empty list, not an error (`SECURITY.md` M-07). A message names the calls
  first, then the id and how to cancel, then the arguments, and a long one
  goes in numbered pieces (M-08).
- **the pads** (v12 and v11): the owner-only events as a second signal
  (treasury, fee, migrator, quote, operator, freeze, migrateOut, ownership,
  pool registered).
- **the pads' books** (`ops/solvency.mjs`), every pass: what each pad holds
  of its quote asset against what its own state says it owes, read at the
  block the pass read to: every curve's reserve, every burn and liquidity
  pot, every creator's unclaimed fees. What is left over (the margin) covers
  the holders' cashback, which the pad keeps per holder and the watch does
  not sum. Every path through the pad leaves the margin alone or raises it,
  except one: a cashback claim, which lowers it by the amount of its event.
  So a margin that fell by more than the `CashbackClaimed` of the pass's
  logs is cbLTC that left the pad, or a debt that entered its books, with no
  reason, and the watch says so at once with the figures and the pad's
  transfers on the explorer; that holds whatever the bug that moved it. A
  pad that holds less than reserves, pots and creator fees is said at once
  and again every hour until it covers them. Three entries need more than
  the two readings and are taken from the logs: creator fees claimed by a
  recipient the last reading did not know, the fees of a recipient read for
  the first time, a coin migrated in with its reserve. Each of them can only
  explain a fall, so the check gives an alarm less, never a false one; a
  fall of up to 100 units (0.000001 cbLTC) is not told. A reading a node
  cannot serve is taken at the next pass over the longer interval, with the
  claims kept meanwhile. On 2026-12-12, block 69,437,642, the v12 pad held
  240.8818 cbLTC against 216.0311 owed to curves (213.7863), pots (1.4689)
  and creator fees to 39 recipients (0.7759), a margin of 24.8507; the v11 pad 2.8214 against
  2.5363, a margin of 0.2850. What the check does not say: that the margin
  covers the cashback to the unit. That is the sum over every holder,
  `contracts/script/ops/cashback.sh` and the reading in `SECURITY.md`
  (2026-11-14), and needs a node that serves the pad's whole history.
- **the site**, every ten minutes: `/api/health` answers, the homepage's (or
  the Create page's) scripts still carry the pad's address, a new deploy is
  reported when the scripts change. A hostile deploy that swapped the address
  the site sends money to is the classic frontend hack; it is reported within
  twenty minutes.
- **a heartbeat** once a day (08:00 UTC), with what is pending and each
  pad's books as last read.

Install, on the VPS: a Telegram bot (BotFather), its token and your chat id in
`/etc/notus/watch.env` (`ops/deploy/watch.env.example`; written with `read -rs`,
root-only), then the unit:

```bash
cd ~/launch-pad && sudo bash ops/deploy/install-units.sh
```

(the script installs the watch and the points service together, each as its
own system user, sandboxed: `ops/deploy/notus-watch.service`; run it again
after a change to a unit). The first message lists what it watches and what
is pending. State (the last block read, the pending operations, the site's
deploy fingerprint, the messages not yet sent, each pad's last reading and
the claims since) lives in
`/var/lib/notus-watch/watch.json`. The Base nodes come from `NOTUS_WATCH_RPC`
(a keyed one first), and the three public nodes are always kept after them:
when a key is refused and one public node rate-limits the server, the watch
reads from the next one instead of going blind (as it did on 2026-11-01 for
an hour). `NOTUS_WATCH_BOOKS=off` leaves the books unread;
`NOTUS_WATCH_BOOKS_TOLERANCE` sets the fall not worth a message, in the
asset's smallest unit. The books' arithmetic has its tests
(`ops/solvency.test.mjs`, run by `npm test` in `web/`). `node ops/watch.mjs --dry --once` runs one
pass and prints instead of sending (from a shell, it writes its state to
`ops/state/watch.json`, gitignored).

## Liteforge's endpoint (`ops/liteforge-endpoint.mjs`)

LitVM's testnet is reached through one RPC endpoint, written once for the
site and the points service (`web/lib/points/endpoints.ts`: the wagmi chain,
the server routes, the explorer API, the bridge page and the
Content-Security-Policy all read it) and named in the contracts' scripts,
`foundry.toml`, the live fork test and the README. When LitVM moves it (the
infrastructure upgrade of 2026-11-10 retired the Caldera endpoints for
Zeeve's, `rpc.testnet.liteforge.zeeve.net`, switched that evening with every
check passed), the script checks the new endpoint and writes it in all of
them (a wallet that added the network before the move keeps the old endpoint
in its own settings and its transactions fail with "Failed to fetch": the site
tries the wallet's node against the chain's head and, when it does not answer
or lags thousands of blocks, shows a notice with a button that asks the
wallet to take the new one, `web/components/WalletRpcNotice.tsx`):

```bash
node ops/liteforge-endpoint.mjs snapshot                         # before the move: the chain as the current endpoint shows it
node ops/liteforge-endpoint.mjs check  <new rpc> [--explorer <url>]
node ops/liteforge-endpoint.mjs switch <new rpc> [--explorer <url>]   # check, then rewrite; no commit, no push
```

`snapshot` writes `ops/liteforge-fingerprint.json`: the chain id, the hashes
of the pad's deploy block and of a recent block, the pad's code and its list
of coins. `check` holds a new endpoint to it: the same chain id, the same
two hashes, the pad with the same code and the same coins, a head at least
as far as the fingerprint and as the points service has read; and it asks of
the endpoint what the site and the service ask: thirty calls in one request,
a browser's cross-origin request from notus-pad.fun, 9,000 blocks of logs in
one call, the pad's first logs. It reads only and names an endpoint by its
host. `switch` refuses an endpoint that fails a check.

After a switch: `cd web && npm run typecheck && npm test`, commit `web`,
`contracts` and `README.md`, push (Netlify builds the site with the new
endpoint in its bundle and in its policy), then on the server
`cd ~/launch-pad && git pull && sudo systemctl restart notus-points` (the
service reads the chain from the same file and resumes from its checkpoint),
and `curl -s https://notus-pad.fun/api/health` for `rpc:liteforge` and
`points`. Between the old endpoint going dark and the push, the testnet's
pages show their placeholders and the service leaves the blocks for its next
pass; Base is untouched. A wallet that already holds the network keeps the
old RPC: its owner edits the network's RPC URL, or removes the network and
lets the site add it again.

If the check fails on the chain itself (another chain id, no code at the
pad's address, other hashes), the state did not come over and a new endpoint
is not enough: the pad would be deployed again (`DeployLitVM.s.sol`, the
owner's call) and its address, deploy block and the season written in
`web/lib/config.ts` and `web/lib/points/chains.ts`. The points service's
record of Season 0 stays on the server whatever the chain does.

## The timelock operations (`contracts/script/ops/timelock.sh`)

The owner's operations on the Base v12 timelock, each scheduled now and
executable by anyone after the delay (24 h). Since the handover of 2026-10-12
the only proposer and canceller is the Safe 2-of-3: an operation is prepared
on the VPS as calldata, signed in the Safe (Transaction Builder → custom data,
two signatures), and executed from the VPS once ready. The key on the VPS
executes; it schedules only on a timelock where it still proposes (a
rehearsal pad's).

| | |
|---|---|
| `safe-calldata set-treasury` | the pad pays its 0.5% to a new address from the execution on (the zero address is refused) |
| `safe-calldata set-migrator` | a migrator deployed with `migrator.sh`, before any coin graduates (a coin keeps the one it graduated through) |
| `safe-calldata set-root FILE` | the pad commits to a migration snapshot's root and freeze block, once (a dry-run file is refused) |
| `safe-calldata revoke` | this machine's key loses PROPOSER and CANCELLER; never the Safe's own (refused: a timelock with no proposer and no admin can never be given one again) |
| `safe-calldata cancel ID` | a pending operation is withdrawn before it is ready: the Safe's one move against a wrong or hostile one; the watch's siren prints the same `to`/`data` |
| `execute ID` | once ready (anyone may); the outcome is read from the transaction's receipt |
| `status ID` | |
| `grant`, `handover`, `revoke`, `set-treasury`, `cancel ID` | the same from this machine's key, for a timelock it proposes on (none on Base today) |

Each `safe-calldata` prints `to` (the timelock), `value` 0 and `data` for the
Transaction Builder, and saves the operation by its id under
`~/notus-ops/<id>.json`, so `execute` finds its arguments. Addresses are asked
at the prompt and echoed back checksummed for a `yes`. The scripts refuse a
node that answers for another chain than the addresses file's, and a
`PRIVATE_KEY` from the environment on a live chain (`ALLOW_PRIVATE_KEY=1` to
insist); the RPC URL travels in `ETH_RPC_URL`, never on a command line. The
watch reports each operation as it lands, and tells how to cancel one it
flags.

Before signing: decode the `data` on another machine (`cast 4byte-decode`,
or paste it into the Safe's decoder) and compare it with what the VPS
printed. The calldata is produced on the VPS; the Safe exists so that the VPS
alone can do nothing, which holds only if a signer reads what it signs.

## Unclaimed cashback (`contracts/script/ops/cashback.sh`)

A coin's holders claim their cashback themselves (`claimCashback`, the button
on the coin's page); what they leave waits in the pad without a term. The
script reads who is owed what and, on a pad that has `claimCashbackFor`,
sends it to them.

```
bash script/ops/cashback.sh 0x<coin>           # the report: no transaction, any pad
bash script/ops/cashback.sh 0x<coin> --push    # the report, then the push in batches, after a yes
```

The report scans the coin's transfers from the pad's deploy block
(`PAD_BLOCK` in the addresses file; `FROM_BLOCK=` to start at the coin's
own) for every address that ever held it, since a holder who sold everything
keeps what accrued while they held, and reads `cashbackOf` for each. It
prints what was claimed so far, what waits, what a push would pay and to how
many wallets, and the largest claims. `MIN=0.001` leaves out the wallets
owed less than that much quote.

The Base v12 pad has no `claimCashbackFor` and its module is fixed: there
`--push` says so and stops, and the report is what there is, for a reminder
to the holders. On a pad that has it, the push goes in transactions of
`BATCH` wallets (default 100), signed by the keystore `notus` (the password
asked once), and each batch's outcome is read from its receipt. Anyone may
call `claimCashbackFor` and the quote goes to the holder alone, so the key
that sends it has no say over where the money goes; it pays the gas. The
list holds wallets, delegated ones (EIP-7702) included; the pad passes
contracts over, and a wallet that cannot be paid keeps its claim. Run the
report again after a push to see what is left.
