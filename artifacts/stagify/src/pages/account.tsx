import { useState } from "react";
import { Layout } from "@/components/layout";
import {
  useGetMyCredits,
  useListCreditTransactions,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { useUser, useClerk } from "@clerk/react";
import { format } from "date-fns";
import { Sparkles, Download, AlertTriangle, Loader2, ArrowDownCircle, ArrowUpCircle, Gift, ShoppingCart, Mail } from "lucide-react";
import { BuyCreditsModal } from "@/components/buy-credits-modal";
import { paymentsEnabled, betaContactEmail } from "@/lib/payments";

const apiBase = `${import.meta.env.BASE_URL.replace(/\/$/, "")}/api`;

function reasonLabel(reason: string): { label: string; icon: React.ReactNode } {
  if (reason === "signup_bonus") return { label: "Welcome bonus", icon: <Gift className="w-4 h-4 text-primary" /> };
  if (reason.startsWith("purchase:")) return { label: "Credit pack purchase", icon: <ShoppingCart className="w-4 h-4 text-green-700" /> };
  if (reason.startsWith("refund_")) return { label: "Refund (failed render)", icon: <ArrowUpCircle className="w-4 h-4 text-amber-600" /> };
  if (reason.startsWith("preview:")) return { label: "Preview generation", icon: <ArrowDownCircle className="w-4 h-4 text-muted-foreground" /> };
  if (reason.startsWith("regenerate:")) return { label: "Preview regeneration", icon: <ArrowDownCircle className="w-4 h-4 text-muted-foreground" /> };
  if (reason.startsWith("final:")) return { label: "HD render", icon: <ArrowDownCircle className="w-4 h-4 text-muted-foreground" /> };
  if (reason.startsWith("grant:admin")) return { label: "Beta credits (gift)", icon: <Gift className="w-4 h-4 text-primary" /> };
  return { label: reason, icon: <ArrowDownCircle className="w-4 h-4 text-muted-foreground" /> };
}

export function Account() {
  const { user } = useUser();
  const { signOut } = useClerk();
  const { toast } = useToast();
  const credits = useGetMyCredits();
  const tx = useListCreditTransactions();
  const [buyOpen, setBuyOpen] = useState(false);
  const [deleteStep, setDeleteStep] = useState<0 | 1 | 2>(0);
  const [deleteText, setDeleteText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    setExporting(true);
    try {
      const res = await fetch(`${apiBase}/account/export`, { credentials: "include" });
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `stagify-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast({ title: "Export ready", description: "Your data has been downloaded." });
    } catch {
      toast({ variant: "destructive", title: "Export failed", description: "Please try again." });
    } finally {
      setExporting(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      const res = await fetch(`${apiBase}/account`, { method: "DELETE", credentials: "include" });
      if (!res.ok) throw new Error("delete failed");
      toast({ title: "Account deleted", description: "Your data has been permanently removed." });
      await signOut();
    } catch {
      toast({ variant: "destructive", title: "Could not delete", description: "Please try again." });
      setDeleting(false);
    }
  };

  const balance = credits.data?.credits ?? 0;
  const transactions = tx.data ?? [];

  return (
    <Layout>
      <div className="max-w-3xl mx-auto w-full space-y-12">
        <div>
          <h1 className="text-4xl font-serif text-foreground mb-2">Account</h1>
          <p className="text-muted-foreground">
            {user?.primaryEmailAddress?.emailAddress}
          </p>
        </div>

        <section className="bg-white border rounded-2xl p-8 shadow-sm">
          <div className="flex items-start justify-between gap-6 flex-wrap">
            <div>
              <h2 className="text-xs uppercase tracking-wider text-muted-foreground font-medium mb-2">Current balance</h2>
              <div className="flex items-center gap-3">
                <Sparkles className="w-7 h-7 text-primary" />
                <span className="text-4xl font-serif text-foreground">{credits.isLoading ? "—" : balance}</span>
                <span className="text-lg text-muted-foreground">{balance === 1 ? "credit" : "credits"}</span>
              </div>
            </div>
            {paymentsEnabled ? (
              <Button onClick={() => setBuyOpen(true)} size="lg" className="h-12 px-6" data-testid="btn-buy-credits">
                <ShoppingCart className="w-4 h-4 mr-2" /> Buy more credits
              </Button>
            ) : betaContactEmail ? (
              <a
                href={`mailto:${betaContactEmail}?subject=Stagify%20beta%20-%20more%20credits`}
                className="inline-flex items-center justify-center gap-2 h-12 px-6 rounded-md border bg-background text-sm font-medium hover:bg-accent"
                data-testid="link-request-credits"
              >
                <Mail className="w-4 h-4" /> Need more? Contact us
              </a>
            ) : (
              <span className="text-sm text-muted-foreground">Private beta · contact admin for more credits</span>
            )}
          </div>
        </section>

        <section className="bg-white border rounded-2xl p-8 shadow-sm">
          <h2 className="text-xl font-serif mb-1">Transaction history</h2>
          <p className="text-sm text-muted-foreground mb-6">All credit movements on your account.</p>
          {tx.isLoading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => <Skeleton key={i} className="h-12 w-full" />)}
            </div>
          ) : transactions.length === 0 ? (
            <p className="text-muted-foreground text-sm">No transactions yet.</p>
          ) : (
            <div className="divide-y">
              {transactions.map((t) => {
                const r = reasonLabel(t.reason);
                const positive = t.delta > 0;
                return (
                  <div key={t.id} className="flex items-center justify-between py-3" data-testid={`tx-${t.id}`}>
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-muted flex items-center justify-center shrink-0">{r.icon}</div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{r.label}</p>
                        <p className="text-xs text-muted-foreground">{format(new Date(t.createdAt), "MMM d, yyyy · HH:mm")}</p>
                      </div>
                    </div>
                    <span className={`font-mono text-sm font-semibold ${positive ? "text-green-700" : "text-foreground"}`}>
                      {positive ? "+" : ""}{t.delta}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="bg-white border rounded-2xl p-8 shadow-sm">
          <h2 className="text-xl font-serif mb-1">Your data (GDPR)</h2>
          <p className="text-sm text-muted-foreground mb-6">Download a copy of everything we have about you, or permanently delete your account.</p>
          <div className="flex flex-col sm:flex-row gap-3">
            <Button variant="outline" onClick={handleExport} disabled={exporting} data-testid="btn-export">
              {exporting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Download className="w-4 h-4 mr-2" />}
              Export my data
            </Button>
            {deleteStep === 0 && (
              <Button
                variant="outline"
                className="text-destructive border-destructive/40 hover:bg-destructive/5 hover:text-destructive"
                onClick={() => setDeleteStep(1)}
                data-testid="btn-delete-start"
              >
                <AlertTriangle className="w-4 h-4 mr-2" /> Delete my account
              </Button>
            )}
          </div>

          {deleteStep >= 1 && (
            <div className="mt-6 p-5 border border-destructive/30 rounded-xl bg-destructive/5">
              <p className="font-medium text-destructive mb-2">This action is irreversible.</p>
              <p className="text-sm text-foreground mb-4">
                We will permanently delete your account, all your projects, photos, and the staged renders from our storage.
                Your remaining credits ({balance}) will be lost.
              </p>
              {deleteStep === 1 ? (
                <div className="flex gap-2">
                  <Button variant="ghost" onClick={() => setDeleteStep(0)}>Cancel</Button>
                  <Button variant="destructive" onClick={() => setDeleteStep(2)} data-testid="btn-delete-continue">
                    I understand, continue
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  <label className="block text-sm">
                    Type <span className="font-mono font-semibold">DELETE</span> to confirm:
                  </label>
                  <input
                    type="text"
                    value={deleteText}
                    onChange={(e) => setDeleteText(e.target.value)}
                    className="w-full max-w-xs px-3 py-2 border rounded-md bg-white"
                    data-testid="input-delete-confirm"
                  />
                  <div className="flex gap-2">
                    <Button variant="ghost" onClick={() => { setDeleteStep(0); setDeleteText(""); }}>Cancel</Button>
                    <Button
                      variant="destructive"
                      disabled={deleteText !== "DELETE" || deleting}
                      onClick={handleDelete}
                      data-testid="btn-delete-confirm"
                    >
                      {deleting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
                      Permanently delete
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
      <BuyCreditsModal open={buyOpen} onClose={() => setBuyOpen(false)} />
    </Layout>
  );
}
