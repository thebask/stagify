import { useState, useMemo } from "react";
import { useLocation } from "wouter";
import { Layout } from "@/components/layout";
import {
  useGetMyCredits,
  useAdminGetOverview,
  useAdminListUsers,
  useAdminGetUsage,
  useAdminListPayments,
  useAdminGrantCredits,
  useAdminStartImpersonation,
  useAdminMergeUsers,
  useAdminPromoteUser,
  useAdminDemoteUser,
  useAdminBanUser,
  useAdminUnbanUser,
  useAdminListExamples,
  useAdminAddExample,
  useAdminDeleteExample,
  useAdminReorderExamples,
  useAdminListExampleSourcePhotos,
  useAdminListHomepageSlots,
  useAdminClearHomepageSlot,
  getAdminListUsersQueryKey,
  getAdminListExamplesQueryKey,
  getAdminListHomepageSlotsQueryKey,
} from "@workspace/api-client-react";
import { AuthImage } from "@/components/auth-image";
import { useQueryClient } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { format } from "date-fns";
import {
  Users as UsersIcon,
  TrendingUp,
  DollarSign,
  Activity,
  Image as ImageIcon,
  Sparkles,
  Calendar,
  CreditCard,
  Shield,
  Gift,
  UserCog,
  AlertTriangle,
  X,
  ShieldCheck,
  ShieldOff,
  Ban,
  RotateCcw,
  Trash2,
  ArrowUp,
  ArrowDown,
  Plus,
} from "lucide-react";

type AdminUser = {
  id: string;
  email?: string | null;
  credits: number;
  jobsCount: number;
  photosCount: number;
  finalsCount: number;
  revenueCents: number;
  createdAt: string;
  isAdmin?: boolean;
  bannedAt?: string | null;
};

const cents = (c: number) =>
  (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

type Tab = "overview" | "users" | "usage" | "payments" | "examples" | "homepage";

export function Admin() {
  const me = useGetMyCredits();
  const [tab, setTab] = useState<Tab>("overview");

  if (me.isLoading) {
    return (
      <Layout>
        <Skeleton className="h-64 w-full" />
      </Layout>
    );
  }
  if (!me.data?.isAdmin) {
    return (
      <Layout>
        <div className="max-w-md mx-auto text-center py-20">
          <Shield className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
          <h1 className="text-2xl font-serif mb-2">Access denied</h1>
          <p className="text-muted-foreground">
            This area is restricted to Stagify administrators.
          </p>
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="max-w-7xl mx-auto w-full">
        <div className="flex items-center gap-3 mb-2">
          <Shield className="w-6 h-6 text-primary" />
          <h1 className="text-3xl font-serif">Admin dashboard</h1>
        </div>
        <p className="text-muted-foreground mb-8">
          Operational view of users, usage, payments, and engagement.
        </p>

        <div className="flex gap-1 border-b mb-8 overflow-x-auto">
          {(
            [
              ["overview", "Overview"],
              ["users", "Users"],
              ["usage", "Usage"],
              ["payments", "Payments"],
              ["examples", "Examples"],
              ["homepage", "Homepage"],
            ] as Array<[Tab, string]>
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              data-testid={`tab-${k}`}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                tab === k
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "overview" && <Overview />}
        {tab === "users" && <UsersTab />}
        {tab === "usage" && <UsageTab />}
        {tab === "payments" && <PaymentsTab />}
        {tab === "examples" && <ExamplesTab />}
        {tab === "homepage" && <HomepageTab />}
      </div>
    </Layout>
  );
}

function StatCard({
  label,
  value,
  sub,
  icon,
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="bg-card border rounded-xl p-5">
      <div className="flex items-center justify-between mb-3">
        <span className="text-sm text-muted-foreground">{label}</span>
        <span className="text-primary">{icon}</span>
      </div>
      <div className="text-2xl font-serif">{value}</div>
      {sub && <div className="text-xs text-muted-foreground mt-1">{sub}</div>}
    </div>
  );
}

function Overview() {
  const { data, isLoading } = useAdminGetOverview();
  if (isLoading || !data) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
    );
  }
  return (
    <div className="space-y-8">
      <section>
        <h2 className="text-sm font-medium text-muted-foreground uppercase tracking-wide mb-3">
          Users
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard label="Total users" value={data.totalUsers} icon={<UsersIcon className="w-5 h-5" />} />
          <StatCard label="New (7d)" value={data.newUsers7d} icon={<TrendingUp className="w-5 h-5" />} />
          <StatCard label="New (30d)" value={data.newUsers30d} icon={<TrendingUp className="w-5 h-5" />} />
          <StatCard label="Active (7d)" value={data.activeUsers7d} sub={`${data.activeUsers30d} in 30d`} icon={<Activity className="w-5 h-5" />} />
        </div>
      </section>
      <section>
        <h2 className="text-sm font-medium text-muted-foreground uppercase tracking-wide mb-3">
          Revenue
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard label="Revenue (all time)" value={cents(data.revenueCentsAllTime)} icon={<DollarSign className="w-5 h-5" />} />
          <StatCard label="Revenue (30d)" value={cents(data.revenueCents30d)} icon={<DollarSign className="w-5 h-5" />} />
          <StatCard label="Revenue (7d)" value={cents(data.revenueCents7d)} icon={<DollarSign className="w-5 h-5" />} />
          <StatCard label="Credits in circulation" value={data.creditsInCirculation.toLocaleString()} icon={<Sparkles className="w-5 h-5" />} />
        </div>
      </section>
      <section>
        <h2 className="text-sm font-medium text-muted-foreground uppercase tracking-wide mb-3">
          Activity
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard label="Total jobs" value={data.totalJobs} icon={<Calendar className="w-5 h-5" />} />
          <StatCard label="Total photos" value={data.totalPhotos} icon={<ImageIcon className="w-5 h-5" />} />
          <StatCard label="Previews generated" value={data.previewsGenerated} icon={<ImageIcon className="w-5 h-5" />} />
          <StatCard label="HD finals generated" value={data.finalsGenerated} icon={<Sparkles className="w-5 h-5" />} />
        </div>
      </section>
    </div>
  );
}

type SortKey = "createdAt" | "engagementScore" | "revenueCents" | "jobsCount" | "credits";

function UsersTab() {
  const { data, isLoading } = useAdminListUsers();
  const { data: me } = useGetMyCredits();
  const startImp = useAdminStartImpersonation();
  const promote = useAdminPromoteUser();
  const demote = useAdminDemoteUser();
  const ban = useAdminBanUser();
  const unban = useAdminUnbanUser();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("engagementScore");
  const [grantTarget, setGrantTarget] = useState<{ id: string; email: string | null } | null>(null);
  const [impPending, setImpPending] = useState<string | null>(null);
  const [rolePending, setRolePending] = useState<string | null>(null);

  const runRoleAction = async (
    label: string,
    successMsg: string,
    fn: () => Promise<unknown>,
    userId: string,
  ) => {
    setRolePending(userId);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: getAdminListUsersQueryKey() });
      toast({ title: successMsg });
    } catch (e: unknown) {
      const msg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ??
        "Please try again.";
      toast({ variant: "destructive", title: `Could not ${label}`, description: msg });
    } finally {
      setRolePending(null);
    }
  };

  const handlePromote = (u: AdminUser) =>
    runRoleAction("promote", `Promoted ${u.email ?? u.id} to admin`, () => promote.mutateAsync({ id: u.id }), u.id);
  const handleDemote = (u: AdminUser) =>
    runRoleAction("demote", `${u.email ?? u.id} is no longer admin`, () => demote.mutateAsync({ id: u.id }), u.id);
  const handleBan = (u: AdminUser) => {
    if (!confirm(`Ban ${u.email ?? u.id}? They will be locked out immediately.`)) return;
    return runRoleAction("ban", `Banned ${u.email ?? u.id}`, () => ban.mutateAsync({ id: u.id }), u.id);
  };
  const handleUnban = (u: AdminUser) =>
    runRoleAction("unban", `Unbanned ${u.email ?? u.id}`, () => unban.mutateAsync({ id: u.id }), u.id);

  const impersonate = async (u: { id: string; email: string | null }) => {
    setImpPending(u.id);
    try {
      await startImp.mutateAsync({ id: u.id });
      await qc.invalidateQueries();
      toast({
        title: "Impersonating",
        description: `Now acting as ${u.email ?? u.id}.`,
      });
      navigate("/app");
    } catch {
      toast({
        variant: "destructive",
        title: "Could not impersonate",
        description: "Please try again.",
      });
    } finally {
      setImpPending(null);
    }
  };

  const rows = useMemo(() => {
    if (!data) return [];
    const filtered = q
      ? data.filter(
          (u) =>
            (u.email ?? "").toLowerCase().includes(q.toLowerCase()) ||
            u.id.toLowerCase().includes(q.toLowerCase()),
        )
      : data;
    return [...filtered].sort((a, b) => {
      if (sort === "createdAt") return b.createdAt.localeCompare(a.createdAt);
      const av = (a[sort] as number) ?? 0;
      const bv = (b[sort] as number) ?? 0;
      return bv - av;
    });
  }, [data, q, sort]);

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (!data) return null;

  return (
    <div className="space-y-4">
      <DuplicatesPanel users={data as AdminUser[]} />
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="text"
          placeholder="Search by email or id..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="flex-1 min-w-[240px] px-3 py-2 text-sm border rounded-md bg-background"
          data-testid="input-user-search"
        />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as SortKey)}
          className="px-3 py-2 text-sm border rounded-md bg-background"
          data-testid="select-user-sort"
        >
          <option value="engagementScore">Sort: Engagement</option>
          <option value="revenueCents">Sort: Revenue</option>
          <option value="jobsCount">Sort: Jobs</option>
          <option value="credits">Sort: Credits</option>
          <option value="createdAt">Sort: Newest</option>
        </select>
        <span className="text-sm text-muted-foreground">{rows.length} users</span>
      </div>
      <div className="border rounded-xl overflow-x-auto bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left">
            <tr>
              <th className="px-4 py-3 font-medium">User</th>
              <th className="px-4 py-3 font-medium">Joined</th>
              <th className="px-4 py-3 font-medium text-right">Credits</th>
              <th className="px-4 py-3 font-medium text-right">Jobs</th>
              <th className="px-4 py-3 font-medium text-right">Photos</th>
              <th className="px-4 py-3 font-medium text-right">Finals</th>
              <th className="px-4 py-3 font-medium text-right">Spent</th>
              <th className="px-4 py-3 font-medium text-right">Score</th>
              <th className="px-4 py-3 font-medium">Last activity</th>
              <th className="px-4 py-3 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id} className={`border-t hover:bg-accent/30 ${u.bannedAt ? "bg-destructive/5" : ""}`}>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-medium truncate max-w-[200px]">{u.email ?? "—"}</span>
                    {u.isAdmin && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-primary/15 text-primary uppercase tracking-wide">
                        <ShieldCheck className="w-2.5 h-2.5" /> Admin
                      </span>
                    )}
                    {u.bannedAt && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-destructive/15 text-destructive uppercase tracking-wide">
                        <Ban className="w-2.5 h-2.5" /> Banned
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground truncate max-w-[240px]">{u.id}</div>
                </td>
                <td className="px-4 py-3 text-muted-foreground">
                  {format(new Date(u.createdAt), "MMM d, yyyy")}
                </td>
                <td className="px-4 py-3 text-right">{u.credits}</td>
                <td className="px-4 py-3 text-right">{u.jobsCount}</td>
                <td className="px-4 py-3 text-right">{u.photosCount}</td>
                <td className="px-4 py-3 text-right">{u.finalsCount}</td>
                <td className="px-4 py-3 text-right font-medium">{cents(u.revenueCents)}</td>
                <td className="px-4 py-3 text-right">
                  <ScorePill score={u.engagementScore} />
                </td>
                <td className="px-4 py-3 text-muted-foreground text-xs">
                  {u.lastActivityAt ? format(new Date(u.lastActivityAt), "MMM d, HH:mm") : "—"}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap">
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setGrantTarget({ id: u.id, email: u.email ?? null })}
                      className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-md border hover:bg-accent"
                      data-testid={`btn-grant-${u.id}`}
                    >
                      <Gift className="w-3 h-3" /> Credits
                    </button>
                    {u.id !== me?.impersonating?.id && (
                      <button
                        type="button"
                        onClick={() => impersonate({ id: u.id, email: u.email ?? null })}
                        disabled={impPending === u.id}
                        className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-md border hover:bg-accent disabled:opacity-60"
                        data-testid={`btn-impersonate-${u.id}`}
                        title="View the app as this user"
                      >
                        <UserCog className="w-3 h-3" />
                        {impPending === u.id ? "…" : "View as"}
                      </button>
                    )}
                    {u.isAdmin ? (
                      <button
                        type="button"
                        onClick={() => handleDemote(u)}
                        disabled={rolePending === u.id || u.id === me?.impersonating?.id}
                        className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-md border hover:bg-accent disabled:opacity-60"
                        data-testid={`btn-demote-${u.id}`}
                        title="Remove admin role"
                      >
                        <ShieldOff className="w-3 h-3" /> Demote
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handlePromote(u)}
                        disabled={rolePending === u.id}
                        className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-md border border-primary/40 text-primary hover:bg-primary/10 disabled:opacity-60"
                        data-testid={`btn-promote-${u.id}`}
                        title="Make this user an admin"
                      >
                        <ShieldCheck className="w-3 h-3" /> Make admin
                      </button>
                    )}
                    {u.bannedAt ? (
                      <button
                        type="button"
                        onClick={() => handleUnban(u)}
                        disabled={rolePending === u.id}
                        className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-md border hover:bg-accent disabled:opacity-60"
                        data-testid={`btn-unban-${u.id}`}
                        title="Restore access for this user"
                      >
                        <RotateCcw className="w-3 h-3" /> Unban
                      </button>
                    ) : (
                      !u.isAdmin && (
                        <button
                          type="button"
                          onClick={() => handleBan(u)}
                          disabled={rolePending === u.id}
                          className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-md border border-destructive/40 text-destructive hover:bg-destructive/10 disabled:opacity-60"
                          data-testid={`btn-ban-${u.id}`}
                          title="Block this user from signing in"
                        >
                          <Ban className="w-3 h-3" /> Ban
                        </button>
                      )
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-muted-foreground">
                  No users match this search.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {grantTarget && (
        <GrantCreditsModal
          target={grantTarget}
          onClose={() => setGrantTarget(null)}
        />
      )}
    </div>
  );
}

function DuplicatesPanel({ users }: { users: AdminUser[] }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const merge = useAdminMergeUsers();
  const [pending, setPending] = useState<string | null>(null);

  // Group by lowercase email; only emails with 2+ rows are duplicates.
  // For each group we pick the "keeper" as the row with the most data
  // (photos > jobs > credits) so a single click does the right thing.
  const groups = useMemo(() => {
    const byEmail = new Map<string, AdminUser[]>();
    for (const u of users) {
      const e = (u.email ?? "").trim().toLowerCase();
      if (!e) continue;
      const arr = byEmail.get(e) ?? [];
      arr.push(u);
      byEmail.set(e, arr);
    }
    const out: Array<{ email: string; keep: AdminUser; drops: AdminUser[] }> = [];
    for (const [email, arr] of byEmail) {
      if (arr.length < 2) continue;
      const sorted = [...arr].sort((a, b) => {
        if (b.photosCount !== a.photosCount) return b.photosCount - a.photosCount;
        if (b.jobsCount !== a.jobsCount) return b.jobsCount - a.jobsCount;
        if (b.revenueCents !== a.revenueCents) return b.revenueCents - a.revenueCents;
        return a.createdAt.localeCompare(b.createdAt);
      });
      out.push({ email, keep: sorted[0], drops: sorted.slice(1) });
    }
    return out;
  }, [users]);

  if (groups.length === 0) return null;

  const doMerge = async (keepId: string, dropId: string, email: string) => {
    const key = `${keepId}:${dropId}`;
    setPending(key);
    try {
      await merge.mutateAsync({ keepId, dropId });
      await qc.invalidateQueries({ queryKey: getAdminListUsersQueryKey() });
      toast({
        title: "Profiles merged",
        description: `${email} now lives on a single profile.`,
      });
    } catch {
      toast({
        variant: "destructive",
        title: "Merge failed",
        description: "Please retry. No data was lost.",
      });
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="border border-amber-300 bg-amber-50 rounded-xl p-4 space-y-3">
      <div className="flex items-center gap-2 text-amber-900">
        <AlertTriangle className="w-4 h-4" />
        <span className="font-medium text-sm">
          Duplicate emails detected ({groups.length})
        </span>
      </div>
      <div className="space-y-2">
        {groups.map((g) => (
          <div
            key={g.email}
            className="bg-white border border-amber-200 rounded-lg p-3 text-sm space-y-2"
            data-testid={`duplicate-group-${g.email}`}
          >
            <div className="font-medium truncate">{g.email}</div>
            <div className="text-xs text-muted-foreground">
              Keep: <span className="font-mono">{g.keep.id}</span>{" "}
              ({g.keep.photosCount} photos, {g.keep.jobsCount} jobs,{" "}
              {g.keep.credits} credits)
            </div>
            <div className="space-y-1.5">
              {g.drops.map((d) => {
                const key = `${g.keep.id}:${d.id}`;
                return (
                  <div
                    key={d.id}
                    className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-amber-100"
                  >
                    <div className="text-xs text-muted-foreground">
                      Remove: <span className="font-mono">{d.id}</span>{" "}
                      ({d.photosCount} photos, {d.jobsCount} jobs, {d.credits} credits)
                    </div>
                    <button
                      type="button"
                      onClick={() => doMerge(g.keep.id, d.id, g.email)}
                      disabled={pending === key}
                      className="text-xs font-medium px-3 py-1 rounded-md bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-60 whitespace-nowrap"
                      data-testid={`btn-merge-${d.id}`}
                    >
                      {pending === key ? "Merging…" : "Merge into kept profile"}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function GrantCreditsModal({
  target,
  onClose,
}: {
  target: { id: string; email: string | null };
  onClose: () => void;
}) {
  const [amount, setAmount] = useState(20);
  const [note, setNote] = useState("");
  const grant = useAdminGrantCredits();
  const qc = useQueryClient();
  const { toast } = useToast();

  const submit = async () => {
    try {
      const res = await grant.mutateAsync({
        id: target.id,
        data: { amount, note: note || undefined },
      });
      toast({
        title: "Credits granted",
        description: `${res.granted} credits added. New balance: ${res.credits}.`,
      });
      await qc.invalidateQueries({ queryKey: getAdminListUsersQueryKey() });
      onClose();
    } catch {
      toast({ variant: "destructive", title: "Grant failed", description: "Please try again." });
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4">
      <div className="bg-card rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
        <div className="flex items-center justify-between p-5 border-b">
          <h3 className="font-serif text-xl">Grant credits</h3>
          <button type="button" onClick={onClose} className="p-1.5 hover:bg-accent rounded-md" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 space-y-4 text-sm">
          <div>
            <div className="text-muted-foreground">Recipient</div>
            <div className="font-medium">{target.email ?? "—"}</div>
            <div className="text-xs text-muted-foreground truncate">{target.id}</div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Amount (credits)</label>
            <input
              type="number"
              min={1}
              max={10000}
              value={amount}
              onChange={(e) => setAmount(Math.max(1, Math.min(10000, Number(e.target.value) || 0)))}
              className="w-full px-3 py-2 border rounded-md bg-background"
              data-testid="input-grant-amount"
            />
            <div className="text-xs text-muted-foreground mt-1">
              ≈ {Math.floor(amount / 4)} complete photos
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Note (optional)</label>
            <input
              type="text"
              value={note}
              maxLength={80}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. beta tester top-up"
              className="w-full px-3 py-2 border rounded-md bg-background"
              data-testid="input-grant-note"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm rounded-md hover:bg-accent"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={grant.isPending || amount <= 0}
              className="px-4 py-2 text-sm rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
              data-testid="btn-grant-confirm"
            >
              {grant.isPending ? "Granting…" : "Grant credits"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ScorePill({ score }: { score: number }) {
  const tone =
    score >= 60
      ? "bg-green-100 text-green-800"
      : score >= 20
        ? "bg-amber-100 text-amber-800"
        : "bg-muted text-muted-foreground";
  return (
    <span className={`inline-flex items-center justify-center min-w-[2.5rem] px-2 py-0.5 rounded-full text-xs font-medium ${tone}`}>
      {score}
    </span>
  );
}

function UsageTab() {
  const { data, isLoading } = useAdminGetUsage();
  if (isLoading || !data) return <Skeleton className="h-96 w-full" />;

  const max = (key: "signups" | "jobsCreated" | "previews" | "finals" | "revenueCents") =>
    Math.max(1, ...data.map((d) => d[key]));

  const totals = data.reduce(
    (acc, d) => ({
      signups: acc.signups + d.signups,
      jobsCreated: acc.jobsCreated + d.jobsCreated,
      previews: acc.previews + d.previews,
      finals: acc.finals + d.finals,
      revenueCents: acc.revenueCents + d.revenueCents,
    }),
    { signups: 0, jobsCreated: 0, previews: 0, finals: 0, revenueCents: 0 },
  );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <StatCard label="Signups (30d)" value={totals.signups} icon={<UsersIcon className="w-4 h-4" />} />
        <StatCard label="Jobs (30d)" value={totals.jobsCreated} icon={<Calendar className="w-4 h-4" />} />
        <StatCard label="Previews (30d)" value={totals.previews} icon={<ImageIcon className="w-4 h-4" />} />
        <StatCard label="Finals (30d)" value={totals.finals} icon={<Sparkles className="w-4 h-4" />} />
        <StatCard label="Revenue (30d)" value={cents(totals.revenueCents)} icon={<DollarSign className="w-4 h-4" />} />
      </div>
      <div className="border rounded-xl overflow-x-auto bg-card">
        <table className="w-full text-xs">
          <thead className="bg-muted/40 text-left">
            <tr>
              <th className="px-3 py-2 font-medium">Day</th>
              <th className="px-3 py-2 font-medium">Signups</th>
              <th className="px-3 py-2 font-medium">Jobs</th>
              <th className="px-3 py-2 font-medium">Previews</th>
              <th className="px-3 py-2 font-medium">Finals</th>
              <th className="px-3 py-2 font-medium">Revenue</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.date} className="border-t">
                <td className="px-3 py-2 font-medium">{d.date}</td>
                <Bar value={d.signups} max={max("signups")} />
                <Bar value={d.jobsCreated} max={max("jobsCreated")} />
                <Bar value={d.previews} max={max("previews")} />
                <Bar value={d.finals} max={max("finals")} />
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
                      <div
                        className="h-full bg-primary"
                        style={{
                          width: `${Math.round((d.revenueCents / max("revenueCents")) * 100)}%`,
                        }}
                      />
                    </div>
                    <span className="w-16 text-right tabular-nums">{cents(d.revenueCents)}</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Bar({ value, max }: { value: number; max: number }) {
  return (
    <td className="px-3 py-2">
      <div className="flex items-center gap-2">
        <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
          <div
            className="h-full bg-primary/70"
            style={{ width: `${Math.round((value / max) * 100)}%` }}
          />
        </div>
        <span className="w-8 text-right tabular-nums">{value}</span>
      </div>
    </td>
  );
}

function PaymentsTab() {
  const { data, isLoading } = useAdminListPayments();
  if (isLoading || !data) return <Skeleton className="h-96 w-full" />;

  const total = data.reduce((s, p) => s + p.priceCents, 0);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <StatCard label="Recent purchases" value={data.length} icon={<CreditCard className="w-4 h-4" />} />
        <StatCard label="Sum (recent)" value={cents(total)} icon={<DollarSign className="w-4 h-4" />} />
        <StatCard
          label="Avg ticket"
          value={data.length ? cents(Math.round(total / data.length)) : cents(0)}
          icon={<TrendingUp className="w-4 h-4" />}
        />
      </div>
      <div className="border rounded-xl overflow-x-auto bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left">
            <tr>
              <th className="px-4 py-3 font-medium">When</th>
              <th className="px-4 py-3 font-medium">User</th>
              <th className="px-4 py-3 font-medium">Pack</th>
              <th className="px-4 py-3 font-medium text-right">Credits</th>
              <th className="px-4 py-3 font-medium text-right">Amount</th>
              <th className="px-4 py-3 font-medium">Stripe session</th>
            </tr>
          </thead>
          <tbody>
            {data.map((p) => (
              <tr key={p.id} className="border-t hover:bg-accent/30">
                <td className="px-4 py-3 text-muted-foreground">
                  {format(new Date(p.createdAt), "MMM d, yyyy HH:mm")}
                </td>
                <td className="px-4 py-3">
                  <div className="font-medium truncate max-w-[220px]">{p.email ?? "—"}</div>
                  <div className="text-xs text-muted-foreground truncate max-w-[220px]">{p.userId}</div>
                </td>
                <td className="px-4 py-3 capitalize">{p.packId ?? "—"}</td>
                <td className="px-4 py-3 text-right">{p.credits}</td>
                <td className="px-4 py-3 text-right font-medium">{cents(p.priceCents)}</td>
                <td className="px-4 py-3 text-xs text-muted-foreground truncate max-w-[200px]">
                  {p.stripeSessionId ?? "—"}
                </td>
              </tr>
            ))}
            {data.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                  No purchases yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ExamplesTab() {
  const { data, isLoading } = useAdminListExamples();
  const addMut = useAdminAddExample();
  const delMut = useAdminDeleteExample();
  const reorderMut = useAdminReorderExamples();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pendingId, setPendingId] = useState<number | null>(null);

  const invalidate = () =>
    qc.invalidateQueries({ queryKey: getAdminListExamplesQueryKey() });

  const handleAdd = async (photoId: number, name?: string) => {
    try {
      await addMut.mutateAsync({ data: { photoId, ...(name ? { name } : {}) } });
      await invalidate();
      toast({ title: "Added to Examples" });
      setPickerOpen(false);
    } catch {
      toast({
        variant: "destructive",
        title: "Could not add",
        description: "Please try again.",
      });
    }
  };

  const handleDelete = async (id: number) => {
    if (!confirm("Remove this photo from the Examples gallery?")) return;
    setPendingId(id);
    try {
      await delMut.mutateAsync({ id });
      await invalidate();
      toast({ title: "Removed" });
    } catch {
      toast({ variant: "destructive", title: "Could not remove" });
    } finally {
      setPendingId(null);
    }
  };

  const move = async (id: number, dir: -1 | 1) => {
    if (!data) return;
    const ids = data.map((r) => r.id);
    const idx = ids.indexOf(id);
    const swap = idx + dir;
    if (idx < 0 || swap < 0 || swap >= ids.length) return;
    const next = [...ids];
    [next[idx], next[swap]] = [next[swap]!, next[idx]!];
    try {
      await reorderMut.mutateAsync({ data: { orderedIds: next } });
      await invalidate();
    } catch {
      toast({ variant: "destructive", title: "Could not reorder" });
    }
  };

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  const rows = data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-lg font-medium">Examples gallery</h2>
          <p className="text-sm text-muted-foreground max-w-2xl">
            These photos are copied into every new user's account as a project
            named "Examples" the first time they open the app. Changes here do
            not affect users who already received their copy.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:opacity-90"
          data-testid="btn-add-example"
        >
          <Plus className="w-4 h-4" /> Add photo
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="border border-dashed rounded-xl p-10 text-center text-muted-foreground">
          No examples yet. Click "Add photo" to pick from your own projects.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {rows.map((r, i) => {
            const displayPath = r.ultraPath ?? r.finalPath ?? r.previewPath;
            return (
              <div
                key={r.id}
                className="border rounded-xl overflow-hidden bg-card flex flex-col"
                data-testid={`example-card-${r.id}`}
              >
                <div className="aspect-[4/3] bg-muted">
                  {displayPath ? (
                    <AuthImage
                      path={displayPath}
                      alt={r.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-xs text-muted-foreground">
                      No preview
                    </div>
                  )}
                </div>
                <div className="p-3 space-y-2">
                  <div className="font-medium text-sm truncate" title={r.name}>
                    {r.name}
                  </div>
                  <div className="flex items-center gap-2 text-[10px] uppercase tracking-wide text-muted-foreground">
                    {r.previewPath && <span>Preview</span>}
                    {r.finalPath && <span>HD</span>}
                    {r.ultraPath && <span>Ultra</span>}
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => move(r.id, -1)}
                        disabled={i === 0 || reorderMut.isPending}
                        className="p-1.5 rounded-md border hover:bg-accent disabled:opacity-40"
                        title="Move up"
                        data-testid={`btn-up-${r.id}`}
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => move(r.id, 1)}
                        disabled={i === rows.length - 1 || reorderMut.isPending}
                        className="p-1.5 rounded-md border hover:bg-accent disabled:opacity-40"
                        title="Move down"
                        data-testid={`btn-down-${r.id}`}
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDelete(r.id)}
                      disabled={pendingId === r.id}
                      className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-md border border-destructive/40 text-destructive hover:bg-destructive/10 disabled:opacity-60"
                      data-testid={`btn-delete-example-${r.id}`}
                    >
                      <Trash2 className="w-3 h-3" /> Remove
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {pickerOpen && (
        <ExamplePicker
          onClose={() => setPickerOpen(false)}
          onPick={handleAdd}
          alreadyAddedIds={
            new Set(rows.map((r) => r.sourcePhotoId).filter((x): x is number => !!x))
          }
        />
      )}
    </div>
  );
}

function HomepageTab() {
  const { data, isLoading } = useAdminListHomepageSlots();
  const clearMut = useAdminClearHomepageSlot();
  const qc = useQueryClient();
  const { toast } = useToast();

  const invalidate = () =>
    qc.invalidateQueries({ queryKey: getAdminListHomepageSlotsQueryKey() });

  const handleClear = async (slot: string) => {
    if (!confirm(`Clear slot "${slot}"?`)) return;
    try {
      await clearMut.mutateAsync({ slot });
      await invalidate();
      toast({ title: "Slot cleared" });
    } catch {
      toast({ variant: "destructive", title: "Could not clear" });
    }
  };

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  const rows = data ?? [];

  const SLOT_LABELS: Record<string, string> = {
    hero_before: "Hero — Before",
    hero_after: "Hero — After",
    tour_1: "Tour 1",
    tour_2: "Tour 2",
    tour_3: "Tour 3",
    tour_4: "Tour 4",
    tour_5: "Tour 5",
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-medium">Homepage slots</h2>
        <p className="text-sm text-muted-foreground max-w-2xl">
          Assign photos from your own projects (use the shield icon next to
          the trash icon on any photo in a project) to power the public
          landing page: the big Hero before/after and the Tour section.
          Hero needs both <em>Before</em> and <em>After</em>. The Tour section
          shows up only when at least 3 tour slots are assigned.
        </p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {rows.map((r) => {
          const assigned = r.assigned === true;
          const displayPath =
            r.ultraPath ?? r.finalPath ?? r.previewPath ?? r.originalPath ?? null;
          return (
            <div
              key={r.slot}
              className="border rounded-xl overflow-hidden bg-card flex flex-col"
              data-testid={`homepage-slot-${r.slot}`}
            >
              <div className="aspect-[4/3] bg-muted">
                {assigned && displayPath ? (
                  <AuthImage
                    path={displayPath}
                    alt={r.name ?? r.slot}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-xs text-muted-foreground">
                    Unassigned
                  </div>
                )}
              </div>
              <div className="p-3 space-y-2">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  {SLOT_LABELS[r.slot] ?? r.slot}
                </div>
                <div className="font-medium text-sm truncate" title={r.name ?? ""}>
                  {assigned ? (r.name ?? "—") : "Empty"}
                </div>
                {r.caption && (
                  <div className="text-xs text-muted-foreground line-clamp-2">
                    {r.caption}
                  </div>
                )}
                {assigned && (
                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={() => handleClear(r.slot)}
                      className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-md border border-destructive/40 text-destructive hover:bg-destructive/10"
                      data-testid={`btn-clear-slot-${r.slot}`}
                    >
                      <Trash2 className="w-3 h-3" /> Clear
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ExamplePicker({
  onClose,
  onPick,
  alreadyAddedIds,
}: {
  onClose: () => void;
  onPick: (photoId: number, name?: string) => void;
  alreadyAddedIds: Set<number>;
}) {
  const { data, isLoading } = useAdminListExampleSourcePhotos();
  const [q, setQ] = useState("");
  const filtered = useMemo(() => {
    const list = data ?? [];
    if (!q) return list;
    const lower = q.toLowerCase();
    return list.filter(
      (p) =>
        p.originalName.toLowerCase().includes(lower) ||
        p.jobName.toLowerCase().includes(lower),
    );
  }, [data, q]);

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-background rounded-xl border w-full max-w-4xl max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between p-4 border-b">
          <div>
            <h3 className="font-serif text-lg">Pick a photo for Examples</h3>
            <p className="text-xs text-muted-foreground">
              Choose from your own projects. The photo must already have a
              preview generated.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-accent"
            data-testid="btn-close-picker"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 border-b">
          <input
            type="text"
            placeholder="Search by photo or project name..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="w-full px-3 py-2 text-sm border rounded-md bg-background"
            data-testid="input-picker-search"
          />
        </div>
        <div className="flex-1 overflow-y-auto p-4">
          {isLoading ? (
            <Skeleton className="h-64 w-full" />
          ) : filtered.length === 0 ? (
            <div className="text-center text-muted-foreground py-10 text-sm">
              No photos match.
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {filtered.map((p) => {
                const already = alreadyAddedIds.has(p.id);
                const displayPath = p.ultraPath ?? p.finalPath ?? p.previewPath;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => !already && onPick(p.id)}
                    disabled={already}
                    className={`text-left border rounded-lg overflow-hidden bg-card transition ${
                      already
                        ? "opacity-50 cursor-not-allowed"
                        : "hover:border-primary hover:shadow-sm"
                    }`}
                    data-testid={`picker-photo-${p.id}`}
                  >
                    <div className="aspect-[4/3] bg-muted">
                      {displayPath && (
                        <AuthImage
                          path={displayPath}
                          alt={p.originalName}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    <div className="p-2">
                      <div className="text-xs font-medium truncate">
                        {p.originalName}
                      </div>
                      <div className="text-[10px] text-muted-foreground truncate">
                        {p.jobName}
                      </div>
                      {already && (
                        <div className="text-[10px] text-primary mt-0.5">
                          Already added
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
