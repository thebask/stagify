import { Link, useLocation } from "wouter";
import { Show, useUser, useClerk } from "@clerk/react";
import { Sparkles, LogOut, User as UserIcon, Settings, Shield, Loader2, UserCog } from "lucide-react";
import {
  useGetMyCredits,
  useListJobs,
  getListJobsQueryKey,
  useAdminStopImpersonation,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { BuyCreditsModal } from "./buy-credits-modal";
import { paymentsEnabled } from "@/lib/payments";

interface LayoutProps {
  children: React.ReactNode;
}

function ProcessingButton() {
  const { data: jobs } = useListJobs({
    query: { queryKey: getListJobsQueryKey(), refetchInterval: 5000 },
  });
  const [, navigate] = useLocation();
  const processing = (jobs ?? []).filter(
    (j) =>
      j.status === "analyzing" ||
      j.status === "finalizing" ||
      (j.processingPhotoCount ?? 0) > 0,
  );
  const totalPhotos = processing.reduce(
    (sum, j) => sum + (j.processingPhotoCount ?? 0),
    0,
  );
  if (processing.length === 0) return null;
  // Always navigate into a specific job — going to "/app" from "/app" looks
  // like a no-op. Pick the most recently updated in-progress job.
  const target = [...processing].sort((a, b) => {
    const at = new Date(a.updatedAt ?? 0).getTime();
    const bt = new Date(b.updatedAt ?? 0).getTime();
    return bt - at;
  })[0];
  const handleClick = () => {
    navigate(`/app/jobs/${target.id}`);
  };
  const count = totalPhotos > 0 ? totalPhotos : processing.length;
  const label = count === 1 ? "1 in progress" : `${count} in progress`;
  return (
    <button
      type="button"
      onClick={handleClick}
      className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 text-blue-700 px-2.5 sm:px-3 py-1.5 text-sm hover:bg-blue-100 transition-colors"
      title="Go to photos currently being processed"
      data-testid="btn-processing-indicator"
    >
      <Loader2 className="w-4 h-4 animate-spin" />
      <span className="hidden sm:inline font-medium">{label}</span>
      <span className="sm:hidden font-medium">{processing.length}</span>
    </button>
  );
}

function CreditsBadge({ onBuy }: { onBuy: () => void }) {
  const { data, isLoading } = useGetMyCredits();
  const credits = data?.credits ?? 0;
  const interactive = paymentsEnabled;
  const Comp: "button" | "span" = interactive ? "button" : "span";
  return (
    <Comp
      {...(interactive ? { type: "button" as const, onClick: onBuy } : {})}
      className={`inline-flex items-center gap-1.5 rounded-full border bg-card px-2.5 sm:px-3 py-1.5 text-sm transition-colors ${interactive ? "hover:bg-accent cursor-pointer" : ""}`}
      data-testid="badge-credits"
    >
      <Sparkles className="w-4 h-4 text-primary" />
      <span className="font-medium">
        {isLoading ? "—" : credits}
      </span>
      <span className="hidden sm:inline font-medium">
        {credits === 1 ? "credit" : "credits"}
      </span>
      {interactive && <span className="hidden md:inline text-xs text-muted-foreground">· Buy more</span>}
    </Comp>
  );
}

function UserMenu() {
  const { user } = useUser();
  const { signOut } = useClerk();
  const { data: me } = useGetMyCredits();
  const [open, setOpen] = useState(false);
  const initial = (user?.firstName ?? user?.primaryEmailAddress?.emailAddress ?? "U")
    .charAt(0)
    .toUpperCase();
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-9 h-9 rounded-full bg-primary/10 text-primary font-medium flex items-center justify-center hover:bg-primary/20 transition-colors"
        data-testid="btn-user-menu"
      >
        {initial}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 mt-2 w-56 bg-card border rounded-lg shadow-lg py-2 z-50">
            <div className="px-3 py-2 border-b">
              <div className="text-sm font-medium truncate">
                {user?.firstName ?? user?.primaryEmailAddress?.emailAddress}
              </div>
              {user?.firstName && (
                <div className="text-xs text-muted-foreground truncate">
                  {user?.primaryEmailAddress?.emailAddress}
                </div>
              )}
            </div>
            <Link
              href="/app/account"
              onClick={() => setOpen(false)}
              className="w-full text-left px-3 py-2 text-sm hover:bg-accent flex items-center gap-2"
              data-testid="link-account"
            >
              <Settings className="w-4 h-4" /> Account & credits
            </Link>
            {me?.isAdmin && (
              <Link
                href="/app/admin"
                onClick={() => setOpen(false)}
                className="w-full text-left px-3 py-2 text-sm hover:bg-accent flex items-center gap-2"
                data-testid="link-admin"
              >
                <Shield className="w-4 h-4" /> Admin dashboard
              </Link>
            )}
            <button
              type="button"
              onClick={() => signOut()}
              className="w-full text-left px-3 py-2 text-sm hover:bg-accent flex items-center gap-2"
              data-testid="btn-signout"
            >
              <LogOut className="w-4 h-4" /> Sign out
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function ImpersonationBanner() {
  const { data: me } = useGetMyCredits();
  const stop = useAdminStopImpersonation();
  const qc = useQueryClient();
  const [, navigate] = useLocation();
  if (!me?.impersonating) return null;
  const target = me.impersonating;
  const exit = async () => {
    try {
      await stop.mutateAsync();
    } catch {
      // Even if the API call fails, clearing the cookie via subsequent
      // queries is safest — fall through to a full state reset.
    }
    await qc.invalidateQueries();
    navigate("/app/admin");
  };
  return (
    <div className="w-full bg-amber-500 text-amber-950 text-sm">
      <div className="container mx-auto px-4 sm:px-6 py-2 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <UserCog className="w-4 h-4 shrink-0" />
          <span className="truncate">
            <span className="font-medium">Impersonating</span>{" "}
            <span className="truncate">{target.email ?? target.id}</span>
          </span>
        </div>
        <button
          type="button"
          onClick={exit}
          disabled={stop.isPending}
          className="text-xs font-medium px-3 py-1 rounded-md bg-amber-950 text-amber-50 hover:bg-amber-900 disabled:opacity-60 whitespace-nowrap"
          data-testid="btn-stop-impersonation"
        >
          {stop.isPending ? "Exiting…" : "Exit impersonation"}
        </button>
      </div>
    </div>
  );
}

export function Layout({ children }: LayoutProps) {
  const [buyOpen, setBuyOpen] = useState(false);
  return (
    <div className="min-h-[100dvh] flex flex-col w-full bg-background selection:bg-primary selection:text-primary-foreground">
      <ImpersonationBanner />
      <header className="sticky top-0 z-50 w-full border-b bg-background/80 backdrop-blur-sm">
        <div className="container mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <Link
            href="/app"
            className="font-serif text-2xl tracking-tight text-primary transition-opacity hover:opacity-80 shrink-0"
            data-testid="link-home"
          >
            Stagify
          </Link>
          <nav className="flex items-center gap-2 sm:gap-4">
            <Link
              href="/app"
              className="hidden md:inline text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
              data-testid="link-dashboard"
            >
              Your projects
            </Link>
            <Link
              href="/app/jobs/new"
              className="text-sm font-medium bg-primary text-primary-foreground px-3 sm:px-4 py-2 rounded-md hover:bg-primary/90 transition-colors whitespace-nowrap"
              data-testid="link-new-job"
            >
              <span className="hidden sm:inline">New project</span>
              <span className="sm:hidden">New</span>
            </Link>
            <Show when="signed-in">
              <ProcessingButton />
              <CreditsBadge onBuy={() => setBuyOpen(true)} />
              <UserMenu />
            </Show>
            <Show when="signed-out">
              <Link
                href="/sign-in"
                className="text-sm font-medium text-foreground hover:underline flex items-center gap-1"
              >
                <UserIcon className="w-4 h-4" /> Sign in
              </Link>
            </Show>
          </nav>
        </div>
      </header>
      <main className="flex-1 container mx-auto px-4 sm:px-6 py-8 md:py-12 flex flex-col">
        {children}
      </main>
      <footer className="py-8 border-t bg-muted/30">
        <div className="container mx-auto px-6 text-center text-sm text-muted-foreground space-y-2">
          <div className="flex items-center justify-center gap-4 text-xs">
            <Link href="/terms" className="hover:text-foreground">Terms</Link>
            <span>·</span>
            <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
            <span>·</span>
            <Link href="/cookies" className="hover:text-foreground">Cookies</Link>
          </div>
          <div>&copy; {new Date().getFullYear()} Stagify. All rights reserved.</div>
        </div>
      </footer>
      <BuyCreditsModal open={buyOpen} onClose={() => setBuyOpen(false)} />
    </div>
  );
}
