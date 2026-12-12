/** A coin's page before its figures are read: shown by the route while the
 *  shell comes from the server (app/token/[address]/loading.tsx) and by the
 *  page while it reads the chain, so the wait reads as one.
 *
 *  Its two columns stand where the page's do. On a phone the page puts the
 *  trade box first and the coin's header under it; a skeleton in the other
 *  order had the two swap places when the figures came (a layout shift of
 *  0.81, the whole screen). The trade box's place is as tall as the box, so
 *  what is under it starts below the screen and has nowhere to jump from. */
export function TokenSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_360px] animate-pulse">
      <div className="order-2 space-y-6 lg:order-1">
        <div className="flex gap-4">
          <div className="w-[72px] h-[72px] rounded-lg bg-zinc-900" />
          <div className="space-y-2 pt-2">
            <div className="h-5 w-40 rounded bg-white/[0.06]" />
            <div className="h-3 w-24 rounded bg-white/[0.06]" />
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-16 rounded-lg bg-zinc-900" />
          ))}
        </div>
        <div className="h-40 rounded-xl bg-zinc-900" />
      </div>
      <div className="order-1 h-[720px] rounded-xl bg-zinc-900 lg:order-2 lg:h-[640px]" />
    </div>
  );
}
