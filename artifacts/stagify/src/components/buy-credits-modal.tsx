import {
  useListCreditPacks,
  useCreateCreditCheckout,
} from "@workspace/api-client-react";
import { Sparkles, X, Mail } from "lucide-react";
import { useState } from "react";
import { paymentsEnabled, betaContactEmail } from "@/lib/payments";

interface Props {
  open: boolean;
  onClose: () => void;
}

export function BuyCreditsModal({ open, onClose }: Props) {
  if (!open) return null;
  if (!paymentsEnabled) {
    return (
      <div className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4">
        <div className="bg-card rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
          <div className="flex items-center justify-between p-6 border-b">
            <h2 className="font-serif text-2xl">Private beta</h2>
            <button type="button" onClick={onClose} className="p-2 hover:bg-accent rounded-md" aria-label="Close">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="p-6 space-y-4 text-sm">
            <p>
              Stagify is currently in private beta. Credit purchases are not available yet.
            </p>
            <p className="text-muted-foreground">
              Need more credits to keep testing? Contact us and we'll top up your account manually.
            </p>
            {betaContactEmail && (
              <a
                href={`mailto:${betaContactEmail}?subject=Stagify%20beta%20-%20more%20credits`}
                className="inline-flex items-center gap-2 bg-primary text-primary-foreground rounded-md px-4 py-2 text-sm font-medium hover:bg-primary/90"
              >
                <Mail className="w-4 h-4" /> Request more credits
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }
  return <BuyCreditsModalInner onClose={onClose} />;
}

function BuyCreditsModalInner({ onClose }: { onClose: () => void }) {
  const { data: packs, isLoading } = useListCreditPacks();
  const checkout = useCreateCreditCheckout();
  const [loadingPack, setLoadingPack] = useState<string | null>(null);

  const handleBuy = async (packId: string) => {
    setLoadingPack(packId);
    try {
      const res = await checkout.mutateAsync({ data: { packId } });
      if (res?.url) window.location.href = res.url;
    } catch {
      setLoadingPack(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4">
      <div className="bg-card rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden">
        <div className="flex items-center justify-between p-6 border-b">
          <div>
            <h2 className="font-serif text-2xl">Buy credits</h2>
            <p className="text-sm text-muted-foreground mt-1">
              1 credit per preview · 3 credits per HD render. 1 complete photo = 4 credits.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 hover:bg-accent rounded-md"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-4">
          {isLoading || !packs
            ? [1, 2, 3].map((i) => (
                <div key={i} className="h-44 rounded-xl bg-muted animate-pulse" />
              ))
            : packs.map((pack) => {
                const usd = (pack.priceCents / 100).toFixed(2);
                const completePhotos = Math.floor(pack.credits / 4);
                const perPhoto = (pack.priceCents / 100 / completePhotos).toFixed(2);
                return (
                  <div
                    key={pack.id}
                    className="rounded-xl border bg-background p-5 flex flex-col"
                  >
                    <div className="flex items-center gap-2 mb-3">
                      <Sparkles className="w-4 h-4 text-primary" />
                      <span className="font-medium">{pack.label}</span>
                    </div>
                    <div className="text-3xl font-serif mb-1">{pack.credits}</div>
                    <div className="text-xs text-muted-foreground mb-4">
                      credits · up to {completePhotos} complete photos
                    </div>
                    <div className="text-2xl font-medium mb-1">${usd}</div>
                    <div className="text-xs text-muted-foreground mb-5">
                      ${perPhoto} per complete photo
                    </div>
                    <button
                      type="button"
                      onClick={() => handleBuy(pack.id)}
                      disabled={loadingPack !== null}
                      className="mt-auto w-full bg-primary text-primary-foreground rounded-md py-2 text-sm font-medium hover:bg-primary/90 disabled:opacity-60"
                      data-testid={`btn-buy-${pack.id}`}
                    >
                      {loadingPack === pack.id ? "Redirecting…" : "Buy"}
                    </button>
                  </div>
                );
              })}
        </div>
        <div className="px-6 py-4 bg-muted/30 text-xs text-muted-foreground text-center">
          Secure payment via Stripe. Credits never expire.
        </div>
      </div>
    </div>
  );
}
