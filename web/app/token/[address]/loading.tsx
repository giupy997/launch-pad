import { TokenSkeleton } from "@/components/TokenSkeleton";

/** Shown the instant a coin page is opened, while its shell comes from the
 *  server (a coin's page is rendered on its first visit, then cached): the
 *  same skeleton the page shows while it reads the chain, so the wait reads
 *  as one. Every other page is static and needs no such file. */
export default function Loading() {
  return <TokenSkeleton />;
}
