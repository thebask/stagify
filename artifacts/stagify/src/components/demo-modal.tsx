import { useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight, Plus, Sparkles } from "lucide-react";
import { Link } from "wouter";
import beforeKitchen from "@assets/5840e605-f0c3-4aa3-ac3a-34611cb93c3f_1778203891105.avif";
import afterKitchen from "@assets/a5eb5b06-1690-4482-9721-72d48eed2e62_1778203869616.png";
import beforeRoom from "@assets/e3b4de45-9f06-439f-ab45-60dd3d8e5ed8_1778203706595.png";
import afterRoom from "@assets/a5eb5b06-1690-4482-9721-72d48eed2e62_1778203879487.png";
import beforeBath from "@assets/53b736d1-737b-49ff-99cc-b435f37f9c46_1778203708650.jpg";
import afterBath from "@assets/53b736d1-737b-49ff-99cc-b435f37f9c46_1778203873460.jpg";

interface DemoPair {
  label: string;
  room: string;
  before: string;
  after: string;
}

const pairs: DemoPair[] = [
  {
    label: "Empty kitchen → modern editorial",
    room: "Kitchen",
    before: beforeKitchen,
    after: afterKitchen,
  },
  {
    label: "Bare living area → warm contemporary",
    room: "Living room",
    before: beforeRoom,
    after: afterRoom,
  },
  {
    label: "Empty bath → spa-style refresh",
    room: "Bathroom",
    before: beforeBath,
    after: afterBath,
  },
];

export function DemoModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [idx, setIdx] = useState(0);
  const pair = pairs[idx];
  const prev = () => setIdx((i) => (i === 0 ? pairs.length - 1 : i - 1));
  const next = () => setIdx((i) => (i === pairs.length - 1 ? 0 : i + 1));

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-5xl p-0 overflow-hidden">
        <DialogTitle className="sr-only">Stagify demo room</DialogTitle>
        <div className="bg-muted/30 px-6 py-4 border-b flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" />
            <span className="text-xs uppercase tracking-wider font-medium text-muted-foreground">
              Demo · 900 Bay Dr #424
            </span>
          </div>
          <span className="text-xs text-muted-foreground">{idx + 1} / {pairs.length}</span>
        </div>

        <div className="p-6">
          <h2 className="font-serif text-2xl mb-1">{pair.label}</h2>
          <p className="text-sm text-muted-foreground mb-5">
            Real photos from a Stagify project. The "Virtually staged" disclosure is added on the final HD render.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <div className="text-xs uppercase tracking-wider text-muted-foreground font-medium mb-2">
                Before
              </div>
              <div className="aspect-[4/3] rounded-lg overflow-hidden border bg-black">
                <img src={pair.before} alt={`${pair.room} before staging`} className="w-full h-full object-cover" />
              </div>
            </div>
            <div>
              <div className="text-xs uppercase tracking-wider text-primary font-medium mb-2">
                After · Stagify
              </div>
              <div className="aspect-[4/3] rounded-lg overflow-hidden border bg-black">
                <img src={pair.after} alt={`${pair.room} after staging`} className="w-full h-full object-cover" />
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 mt-6">
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={prev} disabled={pairs.length < 2}>
                <ChevronLeft className="w-4 h-4 mr-1" /> Previous
              </Button>
              <Button variant="outline" size="sm" onClick={next} disabled={pairs.length < 2}>
                Next <ChevronRight className="w-4 h-4 ml-1" />
              </Button>
            </div>
            <Link
              href="/app/jobs/new"
              onClick={onClose}
              className="inline-flex items-center gap-2 h-10 px-5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 text-sm font-medium w-full sm:w-auto justify-center"
              data-testid="btn-demo-cta"
            >
              <Plus className="w-4 h-4" /> Start your own project
            </Link>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
