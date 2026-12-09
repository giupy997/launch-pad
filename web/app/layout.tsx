import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { Providers } from "./providers";
import { HeaderWallet } from "@/components/HeaderWallet";
import { SOURCE_URL } from "@/lib/site";
import { ChainSwitcher } from "@/components/ChainSwitcher";
import { Nav } from "@/components/Nav";
import { LogoVideo } from "@/components/LogoVideo";
import { BottomNav } from "@/components/BottomNav";
import { InviteCapture } from "@/components/InviteCapture";
import { WalletRpcNotice } from "@/components/WalletRpcNotice";
import Link from "next/link";

const geistSans = localFont({
  src: "./fonts/GeistVF.woff",
  variable: "--font-geist-sans",
  weight: "100 900",
});
const geistMono = localFont({
  src: "./fonts/GeistMonoVF.woff",
  variable: "--font-geist-mono",
  weight: "100 900",
});

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || "https://notus-pad.fun";
const DESCRIPTION =
  "Launch and trade coins priced in cbLTC — Litecoin wrapped by Coinbase — and on LitVM, Litecoin's EVM layer. A transparent bonding curve, a locked pool at graduation, no admin key.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "Notus — launch your coin in cbLTC", template: "%s · Notus" },
  description: DESCRIPTION,
  applicationName: "Notus",
  openGraph: {
    type: "website",
    siteName: "Notus",
    title: "Notus — launch your coin in cbLTC",
    description: DESCRIPTION,
    url: SITE_URL,
  },
  twitter: { card: "summary_large_image", title: "Notus — launch your coin in cbLTC", description: DESCRIPTION },
};

export const viewport: Viewport = { themeColor: "#07080b", colorScheme: "dark" };

// No request headers are read here: the chain a browser last used is in
// wagmi's cookie, which the client reads itself (lib/hooks.ts, useAppChain),
// so every page prerenders as static and a click between sections needs no
// server round trip.
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body
        className={`${geistSans.variable} ${geistMono.variable} font-sans antialiased bg-ink text-marble min-h-screen`}
      >
        <Providers>
          <header className="sticky top-0 z-30 glass border-x-0 border-t-0">
            <div className="mx-auto max-w-6xl px-3 sm:px-5 py-3 flex items-center justify-between gap-2 sm:gap-4">
              <Link href="/" className="group flex items-center gap-3 shrink-0">
                <span className="relative">
                  <LogoVideo className="h-9 w-9 rounded-full object-cover pointer-events-none select-none ring-1 ring-white/20 group-hover:ring-white/50 transition" />
                  <span className="absolute -inset-1 -z-10 rounded-full bg-white/10 blur-md opacity-0 group-hover:opacity-100 transition" />
                </span>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/art/wordmark.png" alt="Notus" draggable={false} className="h-[17px] sm:h-5 w-auto select-none opacity-90 group-hover:opacity-100 transition" />
              </Link>
              <Nav />
              <div className="flex items-center gap-2 shrink-0">
                <ChainSwitcher />
                <HeaderWallet />
              </div>
            </div>
            <div className="divider" />
          </header>
          <WalletRpcNotice />
          {/* a screen tall at least: a page still on its skeleton is short, and the footer stood in view
              under it until the content came and threw it out (a layout shift of 0.27 on a coin's page) */}
          <main className="mx-auto min-h-screen max-w-6xl px-4 sm:px-5 py-8 md:py-12 pb-28 md:pb-14">{children}</main>
          <footer className="mt-10 border-t border-white/[0.06]">
            <div className="mx-auto max-w-6xl px-4 sm:px-5 py-10 mb-16 md:mb-0 grid gap-6 md:grid-cols-[1fr_2fr]">
              <div className="space-y-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/art/wordmark.png" alt="Notus" draggable={false} className="h-6 w-auto select-none" />
                <div className="label">cbLTC · LitVM</div>
                <div className="font-mono text-xs text-zinc-500 flex flex-wrap gap-x-3 gap-y-1">
                  <Link className="underline hover:text-zinc-200" href="/about">
                    About
                  </Link>
                  <Link className="underline hover:text-zinc-200" href="/developers">
                    API
                  </Link>
                  {SOURCE_URL ? (
                    <a className="underline hover:text-zinc-200" href={SOURCE_URL} target="_blank">
                      Source
                    </a>
                  ) : (
                    <span title="The code is published at launch">Source published at launch</span>
                  )}
                  <a className="underline hover:text-zinc-200" href="https://x.com/Notuspad" target="_blank" rel="noreferrer">
                    X
                  </a>
                  <a className="underline hover:text-zinc-200" href="mailto:notuspad@gmail.com">
                    Email
                  </a>
                  <a
                    className="underline hover:text-zinc-200"
                    href="/security/security-assessment-2026-10-12.pdf"
                    target="_blank"
                    rel="noreferrer"
                    title="Independent technical security assessment of 12 October 2026: 11 findings, every one answered; all that applies to the Base pad is fixed"
                  >
                    Security review
                  </a>
                </div>
                <p className="text-xs leading-relaxed text-zinc-500">
                  Independent security review, October 2026: 11 findings, every one answered; everything that applies to the
                  Base pad is fixed, the rest waits for the LitVM pad.{" "}
                  {SOURCE_URL ? (
                    <a className="underline hover:text-zinc-200" href={`${SOURCE_URL}/blob/main/SECURITY.md`} target="_blank" rel="noreferrer">
                      Status of each finding
                    </a>
                  ) : (
                    "The status of each finding is in SECURITY.md"
                  )}
                  .
                </p>
              </div>
              <p className="text-xs leading-relaxed text-zinc-500">
                Notus is an independent token launchpad{SOURCE_URL ? ", open source" : "; its code is published at launch"}. It is not
                affiliated with, endorsed by, or operated by Coinbase, Base, Litecoin, the Litecoin Foundation, LitVM or Lester Labs — their names identify the
                public blockchain networks and protocols this app connects to. Cryptoassets are highly volatile; nothing here is financial
                advice.
              </p>
            </div>
          </footer>
          <InviteCapture />
          <BottomNav />
        </Providers>
      </body>
    </html>
  );
}
