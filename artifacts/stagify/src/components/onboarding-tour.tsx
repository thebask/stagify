import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { UploadCloud, Wand2, Check, Download, Sparkles } from "lucide-react";

const STORAGE_KEY = "stagify_onboarding_v1";

const steps = [
  {
    icon: Sparkles,
    title: "Welcome to Stagify",
    body: "We turn empty or cluttered listing photos into magazine-worthy staged rooms in minutes. You start with 5 free credits — that's 5 complete photos on us.",
  },
  {
    icon: UploadCloud,
    title: "1 · Upload your photos",
    body: "Drag and drop up to 10 photos of one property. JPG, PNG, HEIC and WEBP all work. Phone photos are perfect.",
  },
  {
    icon: Wand2,
    title: "2 · Approve previews",
    body: "We generate quick low-resolution previews (1 credit each). Approve the ones you love, regenerate the rest with extra notes.",
  },
  {
    icon: Download,
    title: "3 · Download high-res",
    body: "Once approved, we render the final HD photos (3 credits each) with the \"Virtually staged\" disclosure watermark, ready for MLS.",
  },
];

export function OnboardingTour({ enabled }: { enabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    if (typeof window === "undefined") return;
    if (window.localStorage.getItem(STORAGE_KEY)) return;
    setOpen(true);
  }, [enabled]);

  const dismiss = () => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEY, new Date().toISOString());
    }
    setOpen(false);
    setStep(0);
  };

  const next = () => {
    if (step < steps.length - 1) setStep(step + 1);
    else dismiss();
  };

  const current = steps[step];
  const Icon = current.icon;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) dismiss(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogTitle className="sr-only">{current.title}</DialogTitle>
        <div className="text-center px-2 py-2">
          <div className="w-14 h-14 mx-auto mb-5 rounded-full bg-primary/10 text-primary flex items-center justify-center">
            <Icon className="w-7 h-7" />
          </div>
          <h2 className="font-serif text-2xl mb-3">{current.title}</h2>
          <p className="text-muted-foreground text-sm leading-relaxed mb-6">
            {current.body}
          </p>
          <div className="flex items-center justify-center gap-1.5 mb-6">
            {steps.map((_, i) => (
              <span
                key={i}
                className={`w-1.5 h-1.5 rounded-full transition-colors ${
                  i === step ? "bg-primary" : "bg-muted"
                }`}
              />
            ))}
          </div>
          <div className="flex gap-3 justify-center">
            <Button variant="ghost" onClick={dismiss} className="text-muted-foreground">
              Skip
            </Button>
            <Button onClick={next} className="min-w-[120px]" data-testid="btn-tour-next">
              {step < steps.length - 1 ? "Next" : (
                <>
                  <Check className="w-4 h-4 mr-1" /> Got it
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
