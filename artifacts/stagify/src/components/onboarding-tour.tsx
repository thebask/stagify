import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  UploadCloud,
  Wand2,
  Check,
  Download,
  Sparkles,
  Layers,
  Crown,
} from "lucide-react";

const STORAGE_KEY = "stagify_onboarding_v2";

const steps = [
  {
    icon: Sparkles,
    title: "Welcome to Stagify",
    body: "Turn empty or cluttered listing photos into magazine-worthy staged rooms in minutes. You start with 5 free credits — enough to test a full room end-to-end.",
  },
  {
    icon: UploadCloud,
    title: "1 · Upload your photos",
    body: "Drag and drop up to 10 photos per project. JPG, PNG, HEIC and WEBP all work. Phone photos are perfect — wide shots, clean verticals, no people.",
  },
  {
    icon: Wand2,
    title: "2 · Review the preview (1cr)",
    body: "We generate a quick preview of each room (1 credit). You can refine it with extra instructions — colors, materials, what to keep — and regenerate until it feels right.",
  },
  {
    icon: Layers,
    title: "3 · Render HD when ready (2cr)",
    body: "Once you approve the preview, generate the HD version (2 credits). It uses the original photo as reference so the room stays true to life. Perfect for most listings and MLS uploads.",
  },
  {
    icon: Crown,
    title: "4 · Or go Ultra (4cr)",
    body: "For premium listings, generate Ultra (4 credits): ~3500 px wide, magazine-grade detail, ready for print brochures and luxury portfolios. Optional — you can do it after HD whenever you want.",
  },
  {
    icon: Download,
    title: "5 · Download and publish",
    body: "Download single photos or the whole batch. Every output carries the \"Virtually staged photo\" disclosure watermark, aligned with NAR and MLS rules.",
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
  const isUltraStep = current.title.startsWith("4");

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) dismiss(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogTitle className="sr-only">{current.title}</DialogTitle>
        <div className="text-center px-2 py-2">
          <div
            className={`w-14 h-14 mx-auto mb-5 rounded-full flex items-center justify-center ${
              isUltraStep
                ? "bg-gradient-to-br from-amber-500 to-amber-700 text-white"
                : "bg-primary/10 text-primary"
            }`}
          >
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
