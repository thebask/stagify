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
  getAdminListUsersQueryKey,
} from "@workspace/api-client-react";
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
  X,
} from "lucide-react";

const cents = (c: number) =>
  (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

type Tab = "overview" | "users" | "usage" | "payments";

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
  const qc = useQueryClient();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("engagementScore");
  const [grantTarget, setGrantTarget] = useState<{ id: string; email: string | null } | null>(null);
  const [impPending, setImpPending] = useState<string | null>(null);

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
              <tr key={u.id} className="border-t hover:bg-accent/30">
                <td className="px-4 py-3">
                  <div className="font-medium truncate max-w-[240px]">{u.email ?? "—"}</div>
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
