import { useEffect, useState } from "react";
import { getConsent, setConsent, initAnalytics } from "@/lib/analytics";
import { Button } from "@/components/ui/button";
import { Link } from "wouter";
import { Cookie } from "lucide-react";

export function CookieBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (getConsent() === "unset") {
      setVisible(true);
    } else if (getConsent() === "granted") {
      initAnalytics();
    }
  }, []);

  if (!visible) return null;

  return (
    <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-4 sm:max-w-md z-50 animate-in slide-in-from-bottom-4">
      <div className="bg-white border shadow-xl rounded-2xl p-5">
        <div className="flex items-start gap-3 mb-4">
          <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
            <Cookie className="w-5 h-5 text-primary" />
          </div>
          <div className="text-sm">
            <p className="font-medium text-foreground mb-1">We value your privacy</p>
            <p className="text-muted-foreground leading-relaxed">
              We use essential cookies to make Stagify work, and optional analytics cookies to
              understand how the product is used. You can change this anytime. See our{" "}
              <Link href="/cookies" className="underline text-foreground">
                Cookie Policy
              </Link>
              .
            </p>
          </div>
        </div>
        <div className="flex gap-2 justify-end">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setConsent("denied");
              setVisible(false);
            }}
            data-testid="btn-cookie-decline"
          >
            Decline
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setConsent("granted");
              setVisible(false);
            }}
            data-testid="btn-cookie-accept"
          >
            Accept analytics
          </Button>
        </div>
      </div>
    </div>
  );
}
