import { useEffect, useMemo, useRef, useState } from "react";
import { Layout } from "@/components/layout";
import { useRoute } from "wouter";
import {
  useGetJob,
  useGenerateJobPreviews,
  useGeneratePhotoPreview,
  useGeneratePhotoFinal,
  useGeneratePhotoUltra,
  useApprovePhoto,
  useDeletePhotoPreviewVersion,
  useRegeneratePhotoPreview,
  useRestorePhotoPreview,
  useDeletePhoto,
  useArchivePhoto,
  useUnarchivePhoto,
  useGetArchivedPhotos,
  useUpdateJob,
  useRetryFailedPhotos,
  useGetMyCredits,
  useAddJobPhoto,
  useCancelJob,
  useUpdatePhoto,
  useImprovePhotoNotes,
  useAdminAddExample,
  useAdminAssignHomepageSlot,
  useAdminShareProject,
  useAdminListUsers,
  getGetJobQueryKey,
  getGetArchivedPhotosQueryKey,
} from "@workspace/api-client-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useUpload } from "@workspace/object-storage-web";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, Wand2, Check, RefreshCw, Download, Loader2, Trash2, Plus, UploadCloud, XCircle, Maximize2, X, ChevronLeft, ChevronRight, ChevronDown, MoreHorizontal, MessageSquarePlus, Sparkles, Pencil, Lightbulb, Undo2, RotateCw, WandSparkles, Shield, Share2, Smartphone, Archive, ArchiveRestore } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { AuthImage, downloadStorageObject } from "@/components/auth-image";

// Playful Stagify-themed "we're working" messages that rotate while photos
// are being generated. The whole UI is English; these are intentionally light
// and a bit cheeky so the user is entertained while the AI does the heavy
// lifting (~30s per photo).
const STAGING_MESSAGES: string[] = [
  "Stagifying the room… (yes, we made that a verb)",
  "Fluffing the cushions",
  "Politely asking the clutter to leave",
  "Negotiating with a throw pillow",
  "Convincing the sofa to look its best",
  "Picking a plant that won't die in real life",
  "Folding the towels just so",
  "Aligning the verticals — no leaning towers in this listing",
  "Asking the kitchen if it wants a fruit bowl",
  "Choosing a tasteful piece of art (no clowns, promise)",
  "Steaming the bedsheets in our imagination",
  "Whispering 'editorial finish' to the camera",
  "Telling the AI: no fantasy skies, please",
  "Removing yesterday's pizza box",
  "Buffing the countertops to magazine shine",
  "Convincing the AI that beige can still be exciting",
  "Pretending we always meant to put the lamp there",
  "Politely dimming the harsh ceiling light",
  "Sweeping under the rug (literally)",
  "Stylist on duty: making your listing look hireable",
  "Adding the smallest amount of art, like a Scandinavian would",
  "Negotiating with the AI about how many plants is too many",
];

function useRotatingMessage(messages: string[], intervalMs = 7000): string {
  const [idx, setIdx] = useState<number>(() => Math.floor(Math.random() * messages.length));
  useEffect(() => {
    const t = setInterval(() => setIdx((i) => (i + 1) % messages.length), intervalMs);
    return () => clearInterval(t);
  }, [messages.length, intervalMs]);
  return messages[idx] ?? "";
}

function PhotoAnalyzingOverlay() {
  const msg = useRotatingMessage(STAGING_MESSAGES);
  return (
    <div className="absolute inset-0 bg-background/60 backdrop-blur-sm flex flex-col items-center justify-center px-6 text-center">
      <Loader2 className="w-10 h-10 text-primary animate-spin mb-3" />
      <span key={msg} className="text-sm font-medium animate-in fade-in duration-300 max-w-xs">
        {msg}
      </span>
    </div>
  );
}

type PhotoNotesEditorProps = {
  photoId: number;
  jobId: number;
  initialNotes: string | null | undefined;
  disabled: boolean;
};

function PhotoNotesEditor({ photoId, jobId, initialNotes, disabled }: PhotoNotesEditorProps) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const updatePhoto = useUpdatePhoto();
  const improveNotes = useImprovePhotoNotes();
  const [value, setValue] = useState(initialNotes ?? "");
  const [open, setOpen] = useState(!!(initialNotes && initialNotes.trim().length > 0));
  const lastSavedRef = useRef<string>(initialNotes ?? "");

  useEffect(() => {
    const incoming = initialNotes ?? "";
    if (incoming !== lastSavedRef.current) {
      lastSavedRef.current = incoming;
      setValue(incoming);
      if (incoming.trim().length > 0) setOpen(true);
    }
  }, [initialNotes]);

  const save = async () => {
    const trimmed = value.trim().slice(0, 1000);
    if (trimmed === (lastSavedRef.current ?? "").trim()) return;
    try {
      await updatePhoto.mutateAsync({
        id: photoId,
        data: { userNotes: trimmed.length > 0 ? trimmed : null },
      });
      lastSavedRef.current = trimmed;
      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      toast({ title: "Instructions saved", description: "They'll be applied on the next generation." });
    } catch {
      toast({ variant: "destructive", title: "Error", description: "Could not save instructions." });
    }
  };

  const handleImprove = async () => {
    try {
      const res = await improveNotes.mutateAsync({
        id: photoId,
        data: { draft: value },
      });
      const improved = (res?.improved ?? "").trim();
      if (!improved) {
        toast({ variant: "destructive", title: "No suggestion", description: "The AI didn't return anything to use." });
        return;
      }
      setValue(improved.slice(0, 1000));
      // Persist immediately so the next generation uses the improved version.
      try {
        await updatePhoto.mutateAsync({
          id: photoId,
          data: { userNotes: improved.slice(0, 1000) },
        });
        lastSavedRef.current = improved.slice(0, 1000);
        queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      } catch {
        // Saving failed but the improved text is still in the textarea; the
        // user can blur to retry. Don't toast an error here — the main action
        // succeeded.
      }
      toast({ title: "Improved", description: "Review the suggestion and edit if needed." });
    } catch {
      toast({ variant: "destructive", title: "Could not improve", description: "Please try again." });
    }
  };

  const charsLeft = 1000 - value.length;
  const hasNotes = (initialNotes ?? "").trim().length > 0;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={disabled}
        className={cn(
          "group w-full flex items-center justify-between gap-3 rounded-xl border-2 border-dashed px-4 py-3 text-left transition-all disabled:opacity-50",
          hasNotes
            ? "border-primary/40 bg-primary/5 hover:bg-primary/10"
            : "border-primary/30 bg-gradient-to-r from-primary/5 via-primary/[0.03] to-transparent hover:border-primary/60 hover:from-primary/10",
        )}
        data-testid={`btn-add-notes-${photoId}`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <span className="flex items-center justify-center w-9 h-9 rounded-full bg-primary/15 text-primary shrink-0 group-hover:bg-primary/25 transition-colors">
            {hasNotes ? <Pencil className="w-4 h-4" /> : <Sparkles className="w-4 h-4" />}
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-foreground">
              {hasNotes ? "Edit your instructions" : "Add specific instructions for this photo"}
            </span>
            <span className="block text-xs text-muted-foreground truncate">
              {hasNotes
                ? "Tap to refine what the AI should do here"
                : "Guide the AI — style, furniture, things to keep or remove"}
            </span>
          </span>
        </span>
        <span className="inline-flex items-center gap-1 text-xs font-medium text-primary shrink-0">
          {hasNotes ? "Edit" : "Add"}
          <Plus className="w-3.5 h-3.5" />
        </span>
      </button>
    );
  }

  return (
    <div className="w-full rounded-xl border border-primary/30 bg-primary/[0.03] p-4">
      <label
        htmlFor={`photo-notes-${photoId}`}
        className="flex items-center justify-between mb-2 text-sm font-semibold text-foreground"
      >
        <span className="inline-flex items-center gap-2">
          <span className="flex items-center justify-center w-7 h-7 rounded-full bg-primary/15 text-primary">
            <Lightbulb className="w-3.5 h-3.5" />
          </span>
          Specific instructions for this photo
        </span>
        <span className={cn("text-xs font-mono", charsLeft < 0 ? "text-destructive" : "text-muted-foreground")}>
          {charsLeft}
        </span>
      </label>
      <div className="relative">
        <textarea
          id={`photo-notes-${photoId}`}
          value={value}
          onChange={(e) => setValue(e.target.value.slice(0, 1000))}
          onBlur={save}
          disabled={disabled || updatePhoto.isPending || improveNotes.isPending}
          rows={3}
          placeholder="e.g. use a Scandinavian style, leave the bookcase empty, add a green velvet sofa…"
          className="w-full text-sm rounded-md border border-input bg-background px-3 py-2 pr-3 pb-12 placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary/40 resize-none disabled:opacity-60"
          data-testid={`input-notes-${photoId}`}
        />
        <Button
          type="button"
          size="sm"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleImprove}
          disabled={disabled || improveNotes.isPending || updatePhoto.isPending}
          className="absolute bottom-2 right-2 h-8 px-3 text-xs font-semibold bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm"
          data-testid={`btn-improve-notes-${photoId}`}
        >
          {improveNotes.isPending ? (
            <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
          ) : (
            <WandSparkles className="w-3.5 h-3.5 mr-1.5" />
          )}
          Improve prompt
        </Button>
      </div>
      <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Sparkles className="w-3 h-3 text-primary/70" />
        Added on top of the AI prompt. Saved when you click outside the field. Applied on the next generation.
      </p>
    </div>
  );
}

export function JobDetails() {
  const [, params] = useRoute("/app/jobs/:id");
  const jobId = parseInt(params?.id || "0", 10);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  // Hook must run on every render path (Rules of Hooks). Compute once at the
  // top so it's not skipped by early returns further below.
  const rotatingHero = useRotatingMessage(STAGING_MESSAGES);

  const { data: job, isLoading, isError } = useGetJob(jobId, {
    query: {
      enabled: !!jobId,
      queryKey: getGetJobQueryKey(jobId),
      // Poll every 3s if the job OR any single photo is processing. Single-photo
      // HD/Ultra regenerations do NOT flip job.status (by design — other photos
      // should not show "Waiting to start…"), so we must also watch each photo's
      // status, otherwise the UI freezes on the optimistic "finalizing" state
      // and never reconciles with the server.
      refetchInterval: (query) => {
        const data = query.state.data;
        const jobStatus = data?.status;
        if (jobStatus === "analyzing" || jobStatus === "finalizing") return 3000;
        const photos = data?.photos;
        if (Array.isArray(photos)) {
          const anyBusy = photos.some(
            (p) => p?.status === "analyzing" || p?.status === "finalizing",
          );
          if (anyBusy) return 3000;
        }
        return false;
      }
    }
  });

  const { data: archivedPhotos } = useGetArchivedPhotos(jobId, {
    query: {
      enabled: !!jobId,
      queryKey: getGetArchivedPhotosQueryKey(jobId),
    },
  });

  const generatePreviews = useGenerateJobPreviews();
  const generatePhotoPreview = useGeneratePhotoPreview();
  const generatePhotoFinal = useGeneratePhotoFinal();
  const generatePhotoUltra = useGeneratePhotoUltra();
  const approvePhoto = useApprovePhoto();
  const regeneratePreview = useRegeneratePhotoPreview();
  const restorePreview = useRestorePhotoPreview();
  const deletePreviewVersion = useDeletePhotoPreviewVersion();
  const deletePhoto = useDeletePhoto();
  const archivePhoto = useArchivePhoto();
  const unarchivePhoto = useUnarchivePhoto();
  const addPhoto = useAddJobPhoto();
  const cancelJob = useCancelJob();
  const retryFailed = useRetryFailedPhotos();
  const updateJob = useUpdateJob();
  const creditsQuery = useGetMyCredits();
  const isAdmin = creditsQuery.data?.isAdmin === true;
  const addExampleMut = useAdminAddExample();
  const assignHomepageMut = useAdminAssignHomepageSlot();
  const shareProjectMut = useAdminShareProject();

  const handleAssignPhoto = async (
    photoId: number,
    target: "examples" | "slot_1" | "slot_2" | "slot_3" | "slot_4" | "slot_5" | "slot_6",
  ) => {
    try {
      if (target === "examples") {
        await addExampleMut.mutateAsync({ data: { photoId } });
        toast({ title: "Added to Examples gallery" });
      } else {
        await assignHomepageMut.mutateAsync({ slot: target, data: { photoId } });
        toast({ title: "Assigned to homepage", description: target.replace("_", " ") });
      }
    } catch (e: unknown) {
      const msg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ??
        "Please try again.";
      toast({ variant: "destructive", title: "Could not assign", description: msg });
    }
  };

  const [shareOpen, setShareOpen] = useState(false);

  const handleShareConfirm = async (email: string) => {
    if (!job?.id) return;
    try {
      const res = await shareProjectMut.mutateAsync({
        jobId: job.id,
        data: { targetEmail: email.trim() },
      });
      toast({
        title: "Project shared",
        description: `Copied ${res.photoCount} photo${res.photoCount === 1 ? "" : "s"} to ${res.targetEmail ?? "the user"}.`,
      });
      setShareOpen(false);
    } catch (e: unknown) {
      const msg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ??
        "Please try again.";
      toast({ variant: "destructive", title: "Could not share", description: msg });
    }
  };

  const [isEditingName, setIsEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");

  const startRename = () => {
    setNameDraft(job?.name ?? "");
    setIsEditingName(true);
  };
  const cancelRename = () => {
    setIsEditingName(false);
    setNameDraft("");
  };
  const submitRename = async () => {
    const trimmed = nameDraft.trim();
    if (!trimmed || trimmed === job?.name) {
      cancelRename();
      return;
    }
    try {
      await updateJob.mutateAsync({ id: jobId, data: { name: trimmed.slice(0, 200) } });
      await queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      setIsEditingName(false);
      toast({ title: "Project renamed" });
    } catch {
      toast({ variant: "destructive", title: "Could not rename", description: "Please try again." });
    }
  };

  const handleRetryFailed = async () => {
    const failedCount = job?.photos?.filter((p) => p.status === "error").length ?? 0;
    const balance = creditsQuery.data?.credits ?? 0;
    if (failedCount > balance) {
      toast({
        variant: "destructive",
        title: "Not enough credits",
        description: `You have ${balance} credits but need ${failedCount} to retry these photos.`,
      });
      return;
    }
    try {
      const res = await retryFailed.mutateAsync({ id: jobId });
      const ids = res?.retried ?? [];
      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      toast({
        title: `Retrying ${ids.length} photo${ids.length === 1 ? "" : "s"}`,
        description: "We'll restage them in the background.",
      });
      for (const pid of ids) {
        enqueueRender(pid, "preview", () =>
          generatePhotoPreview
            .mutateAsync({ id: pid })
            .finally(() => {
              renderInFlightRef.current.delete(pid);
              bumpQueue();
              tryStartNextRender();
              queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
            }),
        );
      }
    } catch {
      toast({ variant: "destructive", title: "Could not retry", description: "Please try again." });
    }
  };

  const MAX_CONCURRENT_RENDERS = 10;
  const renderInFlightRef = useRef<Set<number>>(new Set());
  const renderQueueRef = useRef<Array<{ photoId: number; label: string; run: () => Promise<unknown> }>>([]);
  const [queueVersion, setQueueVersion] = useState(0);
  const bumpQueue = () => setQueueVersion((v) => v + 1);

  const tryStartNextRender = () => {
    while (
      renderInFlightRef.current.size < MAX_CONCURRENT_RENDERS &&
      renderQueueRef.current.length > 0
    ) {
      const task = renderQueueRef.current.shift()!;
      renderInFlightRef.current.add(task.photoId);
      bumpQueue();
      task.run().catch(() => {
        renderInFlightRef.current.delete(task.photoId);
        bumpQueue();
        tryStartNextRender();
      });
    }
  };

  const enqueueRender = (
    photoId: number,
    label: string,
    run: () => Promise<unknown>,
  ) => {
    renderQueueRef.current.push({ photoId, label, run });
    bumpQueue();
    tryStartNextRender();
    if (renderInFlightRef.current.size >= MAX_CONCURRENT_RENDERS) {
      const pos = renderQueueRef.current.findIndex((t) => t.photoId === photoId) + 1;
      toast({
        title: "Queued",
        description: `Max ${MAX_CONCURRENT_RENDERS} renders run at the same time. Position ${pos} in queue — will start automatically.`,
      });
    }
  };

  const isPhotoInRenderFlight = (id: number) => renderInFlightRef.current.has(id);
  const isPhotoQueued = (id: number) =>
    renderQueueRef.current.some((t) => t.photoId === id);
  const queuedCount = renderQueueRef.current.length;
  const inFlightCount = renderInFlightRef.current.size;

  useEffect(() => {
    if (!job) return;
    let freed = false;
    for (const id of Array.from(renderInFlightRef.current)) {
      const p = job.photos.find((ph) => ph.id === id);
      if (!p || (p.status !== "analyzing" && p.status !== "finalizing")) {
        renderInFlightRef.current.delete(id);
        freed = true;
      }
    }
    if (freed) {
      bumpQueue();
      tryStartNextRender();
    }
    void queueVersion;
  }, [job, queueVersion]);

  const handleCancel = async () => {
    if (!confirm("Cancel the in-progress staging? Already completed photos will be kept.")) return;
    try {
      await cancelJob.mutateAsync({ id: jobId });
      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      toast({ title: "Staging canceled", description: "You can try again whenever you like." });
    } catch (e) {
      toast({ variant: "destructive", title: "Error", description: "Could not cancel." });
    }
  };
  const { uploadFile } = useUpload();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [zoomedPhoto, setZoomedPhoto] = useState<{ beforePath: string; afterPath: string | null; name: string; tier: "preview" | "hd" | "ultra" | null; view: "before" | "after"; photoId?: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [photoOrientation, setPhotoOrientation] = useState<Record<number, "portrait" | "landscape" | "square">>({});
  // Per-photo selected tier ("preview" | "hd" | "ultra"). Drives which
  // image is shown in the After panel, which badge color is used, and
  // which file is downloaded. Defaults to the highest tier available;
  // the user can click any of the other available tier pills to switch.
  const [selectedTier, setSelectedTier] = useState<Record<number, "preview" | "hd" | "ultra">>({});
  const dragDepthRef = useRef(0);

  const SEEN_RENDERS_KEY = "stagify:seenRenders";
  const [seenRenders, setSeenRenders] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();
    try {
      const raw = window.localStorage.getItem(SEEN_RENDERS_KEY);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? new Set(arr.filter((x): x is string => typeof x === "string")) : new Set();
    } catch {
      return new Set();
    }
  });
  const renderKey = (photoId: number, tier: "hd" | "ultra", path: string | null | undefined) =>
    path ? `${photoId}:${tier}:${path}` : "";
  const markRenderSeen = (key: string) => {
    if (!key || seenRenders.has(key)) return;
    setSeenRenders((prev) => {
      const next = new Set(prev);
      next.add(key);
      try {
        window.localStorage.setItem(SEEN_RENDERS_KEY, JSON.stringify(Array.from(next)));
      } catch {
        // ignore quota / privacy mode
      }
      return next;
    });
  };

  const handleGeneratePreviews = async () => {
    try {
      await generatePreviews.mutateAsync({ id: jobId });
      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      void import("@/lib/analytics").then((m) => m.track("render_started", { jobId, photos: job?.photos.length ?? 0 }));
      toast({ title: "Analysis started", description: "Our AI is processing your photos." });
    } catch (e) {
      toast({ variant: "destructive", title: "Error", description: "Could not start generation." });
    }
  };

  const handleGeneratePhotoPreview = (photoId: number) => {
    // Optimistic: flip the photo to 'analyzing' immediately so the button is
    // replaced by the spinner the moment the user clicks, instead of waiting
    // for the server round-trip.
    patchPhotoInCache(photoId, { status: "analyzing", errorMessage: null });
    enqueueRender(photoId, "Analyze", async () => {
      try {
        await generatePhotoPreview.mutateAsync({ id: photoId });
        queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      } catch (e) {
        // Roll back optimistic state.
        patchPhotoInCache(photoId, { status: "uploaded" });
        const status = (e as { response?: { status?: number } })?.response?.status;
        if (status === 402) {
          toast({ variant: "destructive", title: "Out of credits", description: "Buy more credits to continue." });
        } else {
          toast({ variant: "destructive", title: "Error", description: "Could not start generation." });
        }
        throw e;
      }
    });
  };

  // Optimistic patch helper: update a single photo inside the cached job
  // immediately, so UI reacts instantly and we don't wait for the round-trip
  // or the full job refetch.
  const patchPhotoInCache = (photoId: number, patch: Record<string, unknown>) => {
    const key = getGetJobQueryKey(jobId);
    queryClient.setQueryData(key, (prev: unknown) => {
      if (!prev || typeof prev !== "object") return prev;
      const j = prev as { photos?: Array<Record<string, unknown>> };
      if (!Array.isArray(j.photos)) return prev;
      return {
        ...j,
        photos: j.photos.map((p) =>
          (p as { id?: number }).id === photoId ? { ...p, ...patch } : p,
        ),
      };
    });
  };

  const handleGeneratePhotoFinal = (photoId: number) => {
    // Pre-flight credit check: HD render costs 2 credits.
    const balance = creditsQuery.data?.credits ?? 0;
    if (balance < 2) {
      toast({
        variant: "destructive",
        title: "Not enough credits",
        description: `HD render costs 2 credits — you have ${balance}. Buy a credit pack to continue.`,
      });
      return;
    }
    // Optimistic: flip status to 'finalizing' immediately so the spinner shows.
    patchPhotoInCache(photoId, { status: "finalizing" });
    enqueueRender(photoId, "HD render", async () => {
      try {
        await generatePhotoFinal.mutateAsync({ id: photoId });
        queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
        queryClient.invalidateQueries({ queryKey: ["/credits/me"] });
      } catch (e: unknown) {
        // Roll back optimistic state.
        patchPhotoInCache(photoId, { status: "preview_ready" });
        const status =
          (e as { response?: { status?: number }; status?: number } | null)
            ?.response?.status ??
          (e as { status?: number } | null)?.status;
        if (status === 402) {
          toast({
            variant: "destructive",
            title: "Not enough credits",
            description: "HD render costs 2 credits. Buy a credit pack to continue.",
          });
        } else if (status === 409) {
          toast({
            variant: "destructive",
            title: "Already in progress",
            description: "This photo is already being rendered.",
          });
        } else {
          toast({
            variant: "destructive",
            title: "Error",
            description: "Could not start the HD render.",
          });
        }
        throw e;
      }
    });
  };

  const handleGeneratePhotoUltra = (photoId: number) => {
    // Pre-flight credit check: Ultra render costs 4 credits.
    const balance = creditsQuery.data?.credits ?? 0;
    if (balance < 4) {
      toast({
        variant: "destructive",
        title: "Not enough credits",
        description: `Ultra render costs 4 credits — you have ${balance}. Buy a credit pack to continue.`,
      });
      return;
    }
    patchPhotoInCache(photoId, { status: "finalizing" });
    enqueueRender(photoId, "Ultra render", async () => {
      try {
        await generatePhotoUltra.mutateAsync({ id: photoId });
        queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
        queryClient.invalidateQueries({ queryKey: ["/credits/me"] });
      } catch (e: unknown) {
        // Roll back to the most appropriate non-processing state we can infer.
        patchPhotoInCache(photoId, { status: "preview_ready" });
        const status =
          (e as { response?: { status?: number }; status?: number } | null)
            ?.response?.status ??
          (e as { status?: number } | null)?.status;
        if (status === 402) {
          toast({
            variant: "destructive",
            title: "Not enough credits",
            description: "Ultra render costs 4 credits. Buy a credit pack to continue.",
          });
        } else if (status === 409) {
          toast({
            variant: "destructive",
            title: "Already in progress",
            description: "This photo is already being rendered.",
          });
        } else {
          toast({
            variant: "destructive",
            title: "Error",
            description: "Could not start the Ultra render.",
          });
        }
        throw e;
      }
    });
  };

  const handleApprove = (photoId: number, approved: boolean) => {
    const nextApproved = approved ? 1 : 0;
    const prevApproved = approved ? 0 : 1;
    // Optimistic flip: button reacts instantly.
    patchPhotoInCache(photoId, { approved: nextApproved });
    approvePhoto.mutateAsync({ id: photoId, data: { approved } }).catch(() => {
      patchPhotoInCache(photoId, { approved: prevApproved });
      toast({ variant: "destructive", title: "Error", description: "Action could not be completed." });
    });
  };

  const handleRegenerate = (photoId: number, iphoneStyle?: boolean) => {
    enqueueRender(photoId, "Regenerate", async () => {
      try {
        await regeneratePreview.mutateAsync({
          id: photoId,
          data: iphoneStyle === undefined ? {} : { iphoneStyle },
        });
        queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      } catch (e) {
        toast({ variant: "destructive", title: "Error", description: "Could not regenerate." });
        throw e;
      }
    });
  };

  const handleRestorePreview = async (photoId: number, previewPath: string) => {
    try {
      await restorePreview.mutateAsync({ id: photoId, data: { previewPath } });
      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      toast({ title: "Version restored", description: "This version is now the current preview." });
    } catch (e) {
      toast({ variant: "destructive", title: "Error", description: "Could not restore this version." });
    }
  };

  const handleDeletePreviewVersion = async (photoId: number, previewPath: string) => {
    if (!confirm("Discard this version? It will be removed from the history.")) return;
    try {
      await deletePreviewVersion.mutateAsync({ id: photoId, data: { previewPath } });
      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      toast({ title: "Version discarded" });
    } catch (e) {
      toast({ variant: "destructive", title: "Error", description: "Could not discard this version." });
    }
  };

  const handleDeletePhoto = async (photoId: number) => {
    if (!confirm("Delete this photo from the project?")) return;
    try {
      await deletePhoto.mutateAsync({ id: photoId });
      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      toast({ title: "Photo deleted" });
    } catch (e) {
      toast({ variant: "destructive", title: "Error", description: "Could not delete the photo. The project might be processing." });
    }
  };

  const handleArchivePhoto = async (photoId: number) => {
    try {
      await archivePhoto.mutateAsync({ id: photoId });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) }),
        queryClient.invalidateQueries({ queryKey: getGetArchivedPhotosQueryKey(jobId) }),
      ]);
      toast({ title: "Photo archived" });
    } catch (e) {
      toast({ variant: "destructive", title: "Error", description: "Could not archive the photo. The project might be processing." });
    }
  };

  const handleUnarchivePhoto = async (photoId: number) => {
    try {
      await unarchivePhoto.mutateAsync({ id: photoId });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) }),
        queryClient.invalidateQueries({ queryKey: getGetArchivedPhotosQueryKey(jobId) }),
      ]);
      toast({ title: "Photo restored" });
    } catch (e) {
      toast({ variant: "destructive", title: "Error", description: "Could not restore the photo. The project might be processing." });
    }
  };

  const handleAddFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;

    const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 MB
    const ACCEPTED_EXT = /\.(jpe?g|png|webp|heic|heif)$/i;
    const HEIC_RE = /\.(heic|heif)$/i;
    const UPLOAD_CONCURRENCY = 4;

    const raw = Array.from(fileList);
    const wrongType: string[] = [];
    const tooBig: string[] = [];
    const accepted: File[] = [];
    for (const f of raw) {
      const isImage = f.type.startsWith("image/") || ACCEPTED_EXT.test(f.name);
      if (!isImage) {
        wrongType.push(f.name);
        continue;
      }
      if (f.size > MAX_FILE_SIZE) {
        tooBig.push(f.name);
        continue;
      }
      accepted.push(f);
    }
    if (wrongType.length) {
      toast({
        variant: "destructive",
        title: "Unsupported format",
        description: `Skipped ${wrongType.length} file(s). Allowed: JPG, PNG, WEBP, HEIC.`,
      });
    }
    if (tooBig.length) {
      toast({
        variant: "destructive",
        title: "Files too large",
        description: `Skipped ${tooBig.length} file(s) over 25 MB.`,
      });
    }
    if (accepted.length === 0) {
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    const hasHeic = accepted.some(
      (f) => HEIC_RE.test(f.name) || ["image/heic", "image/heif"].includes(f.type),
    );
    if (hasHeic) {
      toast({
        title: "Converting iPhone photos…",
        description: "HEIC files are being converted to JPEG.",
      });
    }

    setUploading(true);
    try {
      // Convert HEIC in parallel — sequential was the slowest bottleneck
      // for users dropping 10 iPhone photos at once.
      const prepared = (
        await Promise.all(
          accepted.map(async (f) => {
            if (!HEIC_RE.test(f.name) && !["image/heic", "image/heif"].includes(f.type)) {
              return f;
            }
            try {
              const heic2any = (await import("heic2any")).default;
              const blob = (await heic2any({
                blob: f,
                toType: "image/jpeg",
                quality: 0.92,
              })) as Blob;
              const newName = f.name.replace(HEIC_RE, ".jpg");
              return new File([blob], newName, { type: "image/jpeg" });
            } catch {
              toast({
                variant: "destructive",
                title: "Conversion failed",
                description: `Could not process ${f.name}. Please save as JPG and try again.`,
              });
              return null;
            }
          }),
        )
      ).filter((f): f is File => f !== null);

      if (prepared.length === 0) return;

      // Parallel upload with bounded concurrency + per-file try/catch so that
      // one bad file never silently kills the rest of the batch (which used
      // to drop e.g. 2 out of 4 photos on a single failure).
      let cursor = 0;
      let successCount = 0;
      const failures: string[] = [];

      const runWorker = async () => {
        while (cursor < prepared.length) {
          const file = prepared[cursor++];
          if (!file) break;
          try {
            const uploaded = await uploadFile(file);
            await addPhoto.mutateAsync({
              id: jobId,
              data: { originalPath: uploaded.objectPath, originalName: file.name },
            });
            successCount += 1;
          } catch (e) {
            const msg =
              e instanceof Error && e.message ? e.message : "unknown error";
            failures.push(`${file.name}: ${msg}`);
          }
        }
      };

      await Promise.all(
        Array.from(
          { length: Math.min(UPLOAD_CONCURRENCY, prepared.length) },
          () => runWorker(),
        ),
      );

      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });

      if (successCount > 0) {
        toast({
          title: `${successCount} photo${successCount === 1 ? "" : "s"} added`,
          description:
            failures.length > 0
              ? `${failures.length} failed — try again for those.`
              : `Click "Analyze and make it better" to process them.`,
        });
      }
      if (failures.length > 0 && successCount === 0) {
        toast({
          variant: "destructive",
          title: "Upload failed",
          description: failures[0] ?? "Please try again.",
        });
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  // Slugify project name into a safe filename component.
  // Strips diacritics, lowercases, replaces non-alphanumerics with "-",
  // collapses repeats, trims leading/trailing dashes.
  const slugifyProjectName = (name: string | null | undefined): string => {
    const fallback = "project";
    if (!name) return fallback;
    const s = name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60);
    return s || fallback;
  };

  // Build sequential filename: <projectSlug>_stagify_001.<ext>
  // Index is 1-based and zero-padded to 3 digits.
  const buildDownloadFilename = (
    projectName: string | null | undefined,
    originalName: string | null | undefined,
    indexOneBased: number,
  ): string => {
    const slug = slugifyProjectName(projectName);
    const seq = String(indexOneBased).padStart(3, "0");
    const extMatch = (originalName ?? "").match(/\.([a-zA-Z0-9]{1,5})$/);
    const ext = (extMatch?.[1] ?? "jpg").toLowerCase();
    return `${slug}_stagify_${seq}.${ext}`;
  };

  const handleDownload = async (path: string | null | undefined, filename: string) => {
    if (!path) return;
    try {
      await downloadStorageObject(path, filename);
      toast({ title: "Download started", description: filename });
    } catch {
      toast({
        variant: "destructive",
        title: "Download failed",
        description: "Could not save the image. Try again.",
      });
    }
  };

  // Download a copy with a "Virtually Staged" disclosure watermark burned
  // into the bottom-right corner (for MLS / portal compliance). The badge
  // is composited client-side at download time — the stored render is not
  // modified.
  const handleDownloadWatermarked = async (
    path: string | null | undefined,
    filename: string,
  ) => {
    if (!path) return;
    const wmName = filename.replace(/(\.[a-zA-Z0-9]{1,5})?$/, "_staged$1");
    try {
      await downloadStorageObject(path, wmName, { watermark: "Virtually Staged" });
      toast({ title: "Download started", description: wmName });
    } catch {
      toast({
        variant: "destructive",
        title: "Download failed",
        description: "Could not save the image. Try again.",
      });
    }
  };

  if (isLoading) {
    return (
      <Layout>
        <Skeleton className="h-10 w-1/3 mb-4" />
        <Skeleton className="h-6 w-1/4 mb-12" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          <Skeleton className="h-80 w-full rounded-xl" />
          <Skeleton className="h-80 w-full rounded-xl" />
        </div>
      </Layout>
    );
  }

  if (isError || !job) {
    return (
      <Layout>
        <div className="text-center py-20 bg-muted/30 rounded-2xl">
          <h2 className="text-2xl font-serif mb-2">Project not found</h2>
          <p className="text-muted-foreground">Could not load this project's details.</p>
        </div>
      </Layout>
    );
  }

  const isUploaded = job.status === "draft" || job.status === "uploaded";
  const isAnalyzing = job.status === "analyzing";
  const isPreviewsReady = job.status === "previews_ready";
  const isFinalizing = job.status === "finalizing";
  const isFinalsReady = job.status === "finals_ready";
  const isProcessing = isAnalyzing || isFinalizing;
  const canMutatePhotos = !isProcessing;

  // Top-level progress summary: how many photos are ready vs total, and how
  // many are currently being staged or waiting their turn. Visible whenever
  // there is any activity on the job (server-side processing OR a local queue
  // of clicked photos awaiting their turn under MAX_CONCURRENT_RENDERS).
  const totalPhotos = job.photos.length;
  const readyPhotos = job.photos.filter(
    (p) => p.status === "preview_ready" || p.status === "final_ready",
  ).length;
  const processingPhotos = job.photos.filter(
    (p) => p.status === "analyzing" || p.status === "finalizing",
  ).length;
  const showProgressBar =
    totalPhotos > 0 && (processingPhotos > 0 || queuedCount > 0 || inFlightCount > 0);
  const progressPct = totalPhotos > 0 ? Math.round((readyPhotos / totalPhotos) * 100) : 0;

  // Batch action visibility + a single clear primary per job state, mirroring
  // the per-photo card hierarchy (one solid primary, everything else outline).
  // No business logic changes — same conditions/handlers as before, just
  // grouped by intent so the header doesn't have competing CTAs.
  const hasPendingPreviewWork = job.photos.some(
    (p) => p.status === "uploaded" || p.status === "error",
  );
  const showAnalyzeBatch = isUploaded || (isPreviewsReady && hasPendingPreviewWork);
  const showRetryBatch =
    !isAnalyzing && !isFinalizing && job.photos.some((p) => p.status === "error");
  const showDownloadAll = isPreviewsReady || isFinalsReady;
  // Export is the dominant CTA only once there's nothing left to stage;
  // otherwise "Analyze and make it better" owns the spotlight.
  const downloadAllIsPrimary = showDownloadAll && !showAnalyzeBatch;
  const hasManageGroup = canMutatePhotos || isAdmin;


  return (
    <Layout>
      {(inFlightCount > 0 || queuedCount > 0) && (
        <div
          className="fixed bottom-6 right-6 z-40 max-w-xs rounded-2xl border bg-white shadow-lg px-4 py-3 flex items-center gap-3 animate-in fade-in slide-in-from-bottom-4"
          data-testid="render-queue-banner"
        >
          <div className="flex items-center justify-center w-9 h-9 rounded-full bg-primary/10 text-primary shrink-0">
            <Loader2 className="w-4 h-4 animate-spin" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground leading-tight">
              {inFlightCount} render{inFlightCount === 1 ? "" : "s"} in progress
              {queuedCount > 0 && ` · ${queuedCount} queued`}
            </p>
            <p className="text-xs text-muted-foreground leading-tight">
              {queuedCount > 0
                ? `Max ${MAX_CONCURRENT_RENDERS} run at a time. Queued ones start automatically.`
                : `Up to ${MAX_CONCURRENT_RENDERS} can run at the same time.`}
            </p>
          </div>
        </div>
      )}
      {showProgressBar && (
        <div
          className="mb-6 rounded-2xl border bg-white/70 backdrop-blur px-5 py-4 shadow-sm animate-in fade-in slide-in-from-top-2"
          data-testid="job-progress-bar"
        >
          <div className="flex items-start sm:items-center justify-between gap-3 mb-3 flex-col sm:flex-row">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">
                {readyPhotos} of {totalPhotos} photos ready
                {processingPhotos > 0 && (
                  <span className="ml-2 inline-flex items-center gap-1 text-xs font-medium text-primary">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    {processingPhotos} in progress
                  </span>
                )}
                {queuedCount > 0 && (
                  <span className="ml-2 text-xs font-medium text-amber-700">
                    · {queuedCount} queued
                  </span>
                )}
              </p>
              <p
                key={rotatingHero}
                className="text-xs text-muted-foreground italic mt-0.5 animate-in fade-in duration-300"
              >
                {rotatingHero}
              </p>
            </div>
            <span className="text-2xl font-serif text-primary shrink-0 tabular-nums">
              {progressPct}%
            </span>
          </div>
          <div className="w-full h-2 bg-primary/10 rounded-full overflow-hidden">
            <div
              className="h-full bg-primary transition-all duration-700 ease-out"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      )}
      <div className="flex flex-col md:flex-row md:items-end justify-between mb-8 gap-4">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <span className="hidden sm:flex w-10 h-10 rounded-full bg-primary/10 text-primary items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </span>
            {isEditingName ? (
              <input
                autoFocus
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={submitRename}
                onKeyDown={(e) => {
                  if (e.key === "Enter") submitRename();
                  else if (e.key === "Escape") cancelRename();
                }}
                disabled={updateJob.isPending}
                maxLength={200}
                className="text-4xl font-serif text-foreground bg-transparent border-b-2 border-primary outline-none min-w-[200px] max-w-full"
                data-testid="input-rename-job"
              />
            ) : (
              <button
                type="button"
                onClick={startRename}
                className="group flex items-center gap-2 text-left"
                data-testid="btn-rename-job"
                title="Click to rename"
              >
                <h1 className="text-4xl font-serif text-foreground">{job.name}</h1>
                <Pencil className="w-4 h-4 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
              </button>
            )}
            {isAnalyzing && <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100 border-none"><Loader2 className="w-3 h-3 mr-1 animate-spin" /> Analyzing</Badge>}
            {isFinalizing && <Badge className="bg-primary/20 text-primary hover:bg-primary/20 border-none"><Loader2 className="w-3 h-3 mr-1 animate-spin" /> Final render...</Badge>}
            {isFinalsReady && <Badge className="bg-green-100 text-green-800 hover:bg-green-100 border-none">Completed</Badge>}
          </div>
          <p className="text-muted-foreground text-sm">
            {job.photoCount} photos • Uploaded on {format(new Date(job.createdAt), "MMMM d, yyyy")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-3">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif"
            className="hidden"
            onChange={(e) => handleAddFiles(e.target.files)}
          />

          {/* Manage group: add photos + admin share — neutral, low-emphasis */}
          {hasManageGroup && (
            <div className="flex items-center gap-2">
              {canMutatePhotos && (
                <Button
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  className="min-h-11"
                  data-testid="btn-add-photos"
                >
                  {uploading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Plus className="w-4 h-4 mr-2" />}
                  Add photos
                </Button>
              )}

              {isAdmin && (
                <Button
                  variant="outline"
                  onClick={() => setShareOpen(true)}
                  disabled={shareProjectMut.isPending}
                  className="min-h-11"
                  title="Admin: copy this project to another user's account"
                  data-testid="btn-share-project"
                >
                  {shareProjectMut.isPending ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  ) : (
                    <Share2 className="w-4 h-4 mr-2" />
                  )}
                  Share project
                </Button>
              )}
            </div>
          )}

          {/* Action group: recovery → export → primary, one solid CTA per state */}
          {(showRetryBatch || showDownloadAll || showAnalyzeBatch) && (
            <div
              className={cn(
                "flex flex-wrap items-center gap-2",
                hasManageGroup && "sm:pl-3 sm:border-l border-border",
              )}
            >
              {showRetryBatch && (
                <Button
                  variant="outline"
                  onClick={handleRetryFailed}
                  disabled={retryFailed.isPending}
                  className="min-h-11 border-amber-500/40 text-amber-700 hover:bg-amber-50"
                  data-testid="btn-retry-failed"
                >
                  {retryFailed.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RotateCw className="w-4 h-4 mr-2" />}
                  Retry failed photos
                </Button>
              )}

              {showDownloadAll && (
                <Button
                  variant={downloadAllIsPrimary ? "default" : "outline"}
                  className={cn(
                    "min-h-11 font-semibold",
                    !downloadAllIsPrimary && "border-primary/20 text-primary hover:bg-primary/5",
                  )}
                  onClick={async () => {
                    const finals = (job?.photos ?? []).filter(p => p.finalPath);
                    let i = 1;
                    for (const p of finals) {
                      const fname = buildDownloadFilename(job?.name, p.originalName, i);
                      handleDownload(p.finalPath ?? null, fname);
                      i += 1;
                      await new Promise(r => setTimeout(r, 400));
                    }
                  }}
                  data-testid="btn-download-all"
                >
                  <Download className="w-4 h-4 mr-2" />
                  Download all
                </Button>
              )}

              {showAnalyzeBatch && (
                <Button
                  onClick={handleGeneratePreviews}
                  disabled={generatePreviews.isPending || job.photos.length === 0}
                  className="min-h-11 font-semibold"
                  data-testid="btn-generate-previews"
                >
                  <Wand2 className="w-4 h-4 mr-2" />
                  Analyze and make it better
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      {isAnalyzing && (
        <div className="bg-primary/5 border border-primary/10 rounded-xl p-8 text-center mb-12 animate-in fade-in slide-in-from-bottom-4">
          <div className="inline-flex w-16 h-16 bg-white rounded-full items-center justify-center shadow-sm mb-4">
            <Wand2 className="w-8 h-8 text-primary animate-pulse" />
          </div>
          <h3 className="text-xl font-serif mb-2">{rotatingHero}</h3>
          <p className="text-muted-foreground max-w-lg mx-auto mb-5">
            We're clearing clutter, correcting perspective, and selecting furniture that brings out each space. This takes about a minute per photo.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={handleCancel}
            disabled={cancelJob.isPending}
            data-testid="btn-cancel-job"
            className="border-destructive/30 text-destructive hover:bg-destructive/5"
          >
            <XCircle className="w-4 h-4 mr-2" />
            Cancel staging
          </Button>
        </div>
      )}

      {isFinalizing && (
        <div className="bg-primary/5 border border-primary/10 rounded-xl p-8 text-center mb-12 animate-in fade-in slide-in-from-bottom-4">
          <div className="inline-flex w-16 h-16 bg-white rounded-full items-center justify-center shadow-sm mb-4">
            <Loader2 className="w-8 h-8 text-primary animate-spin" />
          </div>
          <h3 className="text-xl font-serif mb-2">Generating high-resolution renders</h3>
          <p className="text-muted-foreground max-w-lg mx-auto mb-5">
            We're applying photo-realistic textures, natural lighting, and soft shadows. This produces images ready for MLS and real-estate magazines.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={handleCancel}
            disabled={cancelJob.isPending}
            data-testid="btn-cancel-job"
            className="border-destructive/30 text-destructive hover:bg-destructive/5"
          >
            <XCircle className="w-4 h-4 mr-2" />
            Cancel staging
          </Button>
        </div>
      )}

      {canMutatePhotos && job.photos.length > 0 && (
        <div
          role="button"
          tabIndex={0}
          onClick={() => !uploading && fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === " ") && !uploading) {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onDragEnter={(e) => {
            if (uploading) return;
            if (!Array.from(e.dataTransfer.types).includes("Files")) return;
            e.preventDefault();
            dragDepthRef.current += 1;
            setIsDragging(true);
          }}
          onDragOver={(e) => {
            if (uploading) return;
            if (!Array.from(e.dataTransfer.types).includes("Files")) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }}
          onDragLeave={(e) => {
            if (uploading) return;
            e.preventDefault();
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
            if (dragDepthRef.current === 0) setIsDragging(false);
          }}
          onDrop={(e) => {
            if (uploading) return;
            e.preventDefault();
            dragDepthRef.current = 0;
            setIsDragging(false);
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
              handleAddFiles(e.dataTransfer.files);
            }
          }}
          className={cn(
            "mb-8 rounded-2xl border-2 border-dashed transition-colors flex items-center justify-center gap-3 py-6 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
            uploading && "opacity-50 cursor-not-allowed",
            isDragging
              ? "border-primary bg-primary/10 text-primary"
              : "border-muted-foreground/30 hover:border-primary/50 hover:bg-primary/5 text-muted-foreground hover:text-primary",
          )}
          data-testid="dropzone-top"
        >
          {uploading ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : (
            <UploadCloud className="w-5 h-5" />
          )}
          <span className="text-sm font-medium">
            {uploading
              ? "Uploading…"
              : isDragging
              ? "Drop the photos here"
              : "Drag and drop photos here, or click to choose"}
          </span>
          <span className="text-xs text-muted-foreground hidden sm:inline">
            JPG · PNG · WEBP · HEIC — up to 25 MB
          </span>
        </div>
      )}

      <div className="flex flex-col gap-10">
        {(() => {
          const sorted = [...job.photos].sort((a, b) => b.id - a.id);
          const RECENT_COUNT = 10;
          const recent = sorted.slice(0, RECENT_COUNT);
          const older = sorted.slice(RECENT_COUNT);
          const renderCard = (photo: typeof job.photos[number], idx: number) => {
          const hasComparison = !!photo.previewPath;
          // Build the list of tiers the user can actually switch to. We
          // never delete a lower tier when a higher one is generated, so
          // an Ultra-rendered photo still has its HD and Preview
          // available for download or side-by-side comparison.
          type Tier = "preview" | "hd" | "ultra";
          const availableTiers: Array<{ tier: Tier; path: string }> = [];
          if (photo.previewPath) availableTiers.push({ tier: "preview", path: photo.previewPath });
          if (photo.finalPath) availableTiers.push({ tier: "hd", path: photo.finalPath });
          if (photo.ultraPath) availableTiers.push({ tier: "ultra", path: photo.ultraPath });
          // Default = highest available. If the user explicitly picked a
          // tier earlier, honor it — UNLESS that tier no longer exists
          // (e.g. user restored a previous preview which wiped HD/Ultra),
          // in which case fall back to highest available.
          const requestedTier = selectedTier[photo.id];
          const activeTierEntry =
            (requestedTier && availableTiers.find((t) => t.tier === requestedTier)) ||
            availableTiers[availableTiers.length - 1];
          const activeTier: Tier | null = activeTierEntry?.tier ?? null;
          const afterPath = activeTierEntry?.path ?? null;
          // Show the download button as soon as ANY render exists for the
          // photo (preview, HD, or Ultra) — including before the user
          // approves the preview. The watermark / disclosure handling is
          // applied server-side, so an unapproved preview is still safe to
          // download as a working copy.
          const downloadablePath = afterPath ?? null;
          const isUltra = activeTier === "ultra";
          const isFinal = activeTier === "hd";
          const hdKey = renderKey(photo.id, "hd", photo.finalPath);
          const ultraKey = renderKey(photo.id, "ultra", photo.ultraPath);
          const hasNewUltra = !!ultraKey && !seenRenders.has(ultraKey);
          const hasNewHd = !!hdKey && !seenRenders.has(hdKey) && !hasNewUltra;
          // Tier-aware: only mark the tier the user is actually viewing
          // as "seen", so the colored ring keeps drawing attention to any
          // higher tier they haven't looked at yet.
          const markAfterSeen = () => {
            if (activeTier === "ultra" && hasNewUltra) markRenderSeen(ultraKey);
            else if (activeTier === "hd" && hasNewHd) markRenderSeen(hdKey);
          };
          // Color scheme for the After badge + download button, matching
          // the convention used elsewhere in the app (Ultra=amber/gold,
          // HD=primary/olive, Preview=neutral slate).
          const tierLabel: Record<Tier, string> = { preview: "Preview", hd: "HD", ultra: "Ultra" };
          const tierBadgeClass: Record<Tier, string> = {
            preview: "bg-slate-700",
            hd: "bg-primary",
            ultra: "bg-gradient-to-r from-amber-600 to-amber-700",
          };
          const tierPillActiveClass: Record<Tier, string> = {
            preview: "bg-slate-700 text-white border-slate-700 shadow-sm",
            hd: "bg-primary text-white border-primary shadow-sm",
            ultra: "bg-gradient-to-r from-amber-600 to-amber-700 text-white border-amber-700 shadow-sm",
          };
          const tierPillIdleClass: Record<Tier, string> = {
            preview: "text-slate-700 border-slate-300 hover:bg-slate-100",
            hd: "text-primary border-primary/30 hover:bg-primary/5",
            ultra: "text-amber-800 border-amber-300 hover:bg-amber-50",
          };
          const photoBusy = photo.status === "analyzing" || photo.status === "finalizing";
          const photoQueued = isPhotoQueued(photo.id);
          const jobBatchProcessing = job.status === "analyzing" || job.status === "finalizing";
          const waitingForBatch =
            jobBatchProcessing &&
            (photo.status === "uploaded" ||
              (job.status === "finalizing" && photo.status === "preview_ready" && photo.approved === 1 && !photo.finalPath));
          const photoLocked = photoBusy || photoQueued || waitingForBatch || isPhotoInRenderFlight(photo.id);
          const canEditPhoto = !photoBusy && !photoQueued && !waitingForBatch;
          const downloadFilename = buildDownloadFilename(job?.name, photo.originalName, idx + 1);
          // Download is the dominant CTA only once an approved final render
          // exists; before that a stronger primary (Approve / Generate HD)
          // owns the spotlight, so export stays visually subordinate.
          const downloadIsPrimary = photo.approved === 1 && !!photo.finalPath;
          const exportControl =
            downloadablePath && activeTier ? (
              <div className="inline-flex" data-testid={`download-group-${photo.id}`}>
                <Button
                  variant={downloadIsPrimary ? "default" : "outline"}
                  onClick={() => handleDownload(downloadablePath, downloadFilename)}
                  className="min-h-11 rounded-r-none border-r-0"
                  data-testid={`btn-download-${photo.id}`}
                >
                  <Download className="w-4 h-4 mr-2" />
                  Download
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant={downloadIsPrimary ? "default" : "outline"}
                      className="min-h-11 px-2 rounded-l-none"
                      aria-label="Download options"
                      data-testid={`btn-download-options-${photo.id}`}
                    >
                      <ChevronDown className="w-4 h-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuLabel>
                      Download {activeTier ? tierLabel[activeTier] : ""}
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => handleDownload(downloadablePath, downloadFilename)}
                      data-testid={`menu-download-clean-${photo.id}`}
                    >
                      <Download className="w-4 h-4 mr-2" /> Clean copy
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => handleDownloadWatermarked(downloadablePath, downloadFilename)}
                      data-testid={`menu-download-watermark-${photo.id}`}
                    >
                      <Shield className="w-4 h-4 mr-2" /> With “Virtually Staged” watermark
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ) : null;
          return (
            <div
              key={photo.id}
              className={cn(
                "flex flex-col bg-white rounded-2xl border shadow-sm overflow-hidden animate-in fade-in slide-in-from-bottom-8 transition-shadow",
                hasNewUltra && "ring-2 ring-amber-500 ring-offset-2 ring-offset-background shadow-lg shadow-amber-500/20",
                hasNewHd && !hasNewUltra && "ring-2 ring-primary ring-offset-2 ring-offset-background shadow-lg shadow-primary/20",
              )}
              style={{ animationDelay: `${idx * 100}ms`, animationFillMode: 'both' }}
              data-testid={`photo-card-${photo.id}`}
            >
              <div className="flex items-center justify-between px-5 py-3 border-b bg-muted/20">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="flex items-center justify-center w-7 h-7 rounded-full bg-primary/10 text-primary shrink-0 text-xs font-semibold font-mono">
                    {idx + 1}
                  </span>
                  <span className="text-sm font-medium text-foreground truncate">{photo.originalName}</span>
                  {photo.approved === 1 && (
                    <span className="text-xs text-green-700 bg-green-100 px-2 py-0.5 rounded-full font-medium whitespace-nowrap">Approved</span>
                  )}
                  {photo.status === 'analyzing' && (
                    <span className="text-xs text-blue-700 bg-blue-100 px-2 py-0.5 rounded-full font-medium whitespace-nowrap inline-flex items-center"><Loader2 className="w-3 h-3 mr-1 animate-spin"/>Analyzing</span>
                  )}
                  {photo.status === 'finalizing' && photo.processingTier === 'ultra' && (
                    <span className="text-xs text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full font-medium whitespace-nowrap inline-flex items-center"><Loader2 className="w-3 h-3 mr-1 animate-spin"/>Generating Ultra…</span>
                  )}
                  {photo.status === 'finalizing' && photo.processingTier !== 'ultra' && (
                    <span className="text-xs text-primary bg-primary/10 px-2 py-0.5 rounded-full font-medium whitespace-nowrap inline-flex items-center"><Loader2 className="w-3 h-3 mr-1 animate-spin"/>Generating HD…</span>
                  )}
                  {photo.status === 'error' && (
                    <span className="text-xs text-destructive bg-destructive/10 px-2 py-0.5 rounded-full font-medium whitespace-nowrap inline-flex items-center"><AlertCircle className="w-3 h-3 mr-1"/>Error</span>
                  )}
                  {photoQueued && !photoBusy && (
                    <span className="text-xs text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full font-medium whitespace-nowrap inline-flex items-center"><Loader2 className="w-3 h-3 mr-1 animate-spin"/>Queued</span>
                  )}
                  {waitingForBatch && !photoBusy && !photoQueued && (
                    <span className="text-xs text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full font-medium whitespace-nowrap inline-flex items-center"><Loader2 className="w-3 h-3 mr-1 animate-spin"/>Waiting to start…</span>
                  )}
                  {hasNewUltra && (
                    <span
                      className="text-[10px] font-bold tracking-wider uppercase text-white bg-gradient-to-r from-amber-600 to-amber-700 px-2 py-0.5 rounded-full whitespace-nowrap shadow-sm animate-pulse"
                      data-testid={`badge-new-ultra-${photo.id}`}
                    >
                      New Ultra
                    </span>
                  )}
                  {hasNewHd && (
                    <span
                      className="text-[10px] font-bold tracking-wider uppercase text-white bg-primary px-2 py-0.5 rounded-full whitespace-nowrap shadow-sm animate-pulse"
                      data-testid={`badge-new-hd-${photo.id}`}
                    >
                      New HD
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  {isAdmin && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-primary p-2 rounded-md transition-colors"
                          title="Admin: assign to homepage / examples"
                          data-testid={`btn-assign-photo-${photo.id}`}
                        >
                          <Shield className="w-4 h-4" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-56">
                        <DropdownMenuLabel>Homepage showcase</DropdownMenuLabel>
                        {([1, 2, 3, 4, 5, 6] as const).map((n) => (
                          <DropdownMenuItem
                            key={n}
                            onClick={() =>
                              handleAssignPhoto(photo.id, `slot_${n}` as
                                | "slot_1" | "slot_2" | "slot_3" | "slot_4" | "slot_5" | "slot_6")
                            }
                          >
                            Use in homepage slot {n}
                          </DropdownMenuItem>
                        ))}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => handleAssignPhoto(photo.id, "examples")}>
                          Add to Examples gallery
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                  {canEditPhoto && (
                    <button
                      type="button"
                      onClick={() => handleArchivePhoto(photo.id)}
                      disabled={archivePhoto.isPending}
                      className="text-muted-foreground hover:text-primary p-2 rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                      title="Archive photo (move it out of the way; you can restore it later)"
                      aria-label="Archive photo"
                      data-testid={`btn-archive-photo-${photo.id}`}
                    >
                      <Archive className="w-4 h-4" />
                    </button>
                  )}
                  {canEditPhoto && (
                    <button
                      type="button"
                      onClick={() => handleDeletePhoto(photo.id)}
                      disabled={deletePhoto.isPending}
                      className="text-muted-foreground hover:text-destructive p-2 rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive disabled:opacity-50"
                      title="Delete photo"
                      aria-label="Delete photo"
                      data-testid={`btn-delete-photo-${photo.id}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {hasComparison ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-px bg-border">
                  <div className={cn(
                    "relative bg-muted",
                    photoOrientation[photo.id] === "portrait" ? "aspect-[2/3]" : "aspect-[16/9]",
                  )}>
                    <button
                      type="button"
                      onClick={() => setZoomedPhoto({ beforePath: photo.originalPath, afterPath: afterPath ?? null, name: photo.originalName, tier: activeTier, view: "before", photoId: photo.id })}
                      className="absolute inset-0 w-full h-full group/zoom cursor-zoom-in"
                      title="Click to zoom"
                      data-testid={`btn-zoom-before-${photo.id}`}
                    >
                      <AuthImage
                        path={photo.originalPath}
                        alt="Before"
                        className="absolute inset-0 w-full h-full object-contain"
                        onLoad={(e) => {
                          const img = e.currentTarget;
                          if (!img.naturalWidth || !img.naturalHeight) return;
                          const ratio = img.naturalWidth / img.naturalHeight;
                          const orientation = ratio > 1.05 ? "landscape" : ratio < 0.95 ? "portrait" : "square";
                          setPhotoOrientation((prev) => prev[photo.id] === orientation ? prev : { ...prev, [photo.id]: orientation });
                        }}
                      />
                      <div className="absolute inset-0 bg-black/0 group-hover/zoom:bg-black/20 transition-colors flex items-center justify-center">
                        <div className="bg-white/90 text-foreground rounded-full p-2.5 opacity-0 group-hover/zoom:opacity-100 transition-opacity shadow-lg">
                          <Maximize2 className="w-5 h-5" />
                        </div>
                      </div>
                    </button>
                    <div className="absolute top-3 left-3 bg-black/60 text-white text-xs px-2.5 py-1 rounded backdrop-blur-sm tracking-wide uppercase pointer-events-none">Before</div>
                  </div>
                  <div className={cn(
                    "relative bg-muted",
                    photoOrientation[photo.id] === "portrait" ? "aspect-[2/3]" : "aspect-[16/9]",
                  )}>
                    <button
                      type="button"
                      onClick={() => {
                        markAfterSeen();
                        setZoomedPhoto({ beforePath: photo.originalPath, afterPath: afterPath ?? null, name: photo.originalName, tier: activeTier, view: "after", photoId: photo.id });
                      }}
                      className="absolute inset-0 w-full h-full group/zoom cursor-zoom-in"
                      title="Click to zoom"
                      data-testid={`btn-zoom-after-${photo.id}`}
                    >
                      <AuthImage
                        path={afterPath ?? null}
                        alt="After"
                        className="absolute inset-0 w-full h-full object-contain"
                      />
                      <div className="absolute inset-0 bg-black/0 group-hover/zoom:bg-black/20 transition-colors flex items-center justify-center">
                        <div className="bg-white/90 text-foreground rounded-full p-2.5 opacity-0 group-hover/zoom:opacity-100 transition-opacity shadow-lg">
                          <Maximize2 className="w-5 h-5" />
                        </div>
                      </div>
                    </button>
                    <div
                      className={cn(
                        "absolute top-3 left-3 text-white text-xs px-2.5 py-1 rounded backdrop-blur-sm tracking-wide uppercase pointer-events-none font-semibold shadow-sm",
                        activeTier ? tierBadgeClass[activeTier] : "bg-primary",
                      )}
                      data-testid={`badge-tier-${photo.id}`}
                    >
                      After{activeTier ? ` · ${tierLabel[activeTier]}` : ""}
                    </div>
                    {(isFinal || isUltra) && (
                      <div className="absolute bottom-2 right-3 text-[10px] text-white/80 drop-shadow-md tracking-wider uppercase pointer-events-none">
                        Virtually staged photo
                      </div>
                    )}
                    {photo.status === 'analyzing' && (
                      <PhotoAnalyzingOverlay />
                    )}
                    {photo.status === 'finalizing' && (
                      <PhotoAnalyzingOverlay />
                    )}
                  </div>
                </div>
              ) : (
                <div className="relative bg-muted aspect-[16/9]">
                  <AuthImage
                    path={photo.originalPath}
                    alt="Original"
                    className="absolute inset-0 w-full h-full object-contain"
                  />
                  {photo.status === 'analyzing' && (
                    <PhotoAnalyzingOverlay />
                  )}
                  {photo.status === 'error' && (
                    <div className="absolute inset-0 bg-destructive/10 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center">
                      <AlertCircle className="w-10 h-10 text-destructive mb-2" />
                      <span className="text-sm font-medium text-destructive mb-1">Staging failed</span>
                      <span className="text-xs text-destructive/80 max-w-md">{photo.errorMessage}</span>
                    </div>
                  )}
                  {waitingForBatch && (
                    <div className="absolute inset-0 bg-amber-50/70 backdrop-blur-sm flex flex-col items-center justify-center">
                      <Loader2 className="w-10 h-10 text-amber-700 animate-spin mb-2" />
                      <span className="text-sm font-medium text-amber-900">Waiting to start…</span>
                    </div>
                  )}
                  {(photo.status === 'uploaded' || photo.status === 'error') && !photoQueued && !waitingForBatch && (
                    <div className="absolute bottom-3 right-3">
                      <Button
                        size="sm"
                        onClick={() => handleGeneratePhotoPreview(photo.id)}
                        disabled={photoLocked}
                        className="shadow-lg"
                        data-testid={`btn-generate-photo-preview-${photo.id}`}
                      >
                        <Wand2 className="w-4 h-4 mr-2" />
                        {photo.status === 'error' ? 'Try again' : 'Analyze and make it better'}
                      </Button>
                    </div>
                  )}
                  {photoQueued && !photoBusy && (
                    <div className="absolute inset-0 bg-amber-50/70 backdrop-blur-sm flex flex-col items-center justify-center">
                      <Loader2 className="w-8 h-8 text-amber-700 animate-spin mb-2" />
                      <span className="text-sm font-medium text-amber-900">Waiting in queue…</span>
                    </div>
                  )}
                </div>
              )}

              {availableTiers.length > 1 && (
                <div className="px-5 py-3 border-t bg-muted/10 flex flex-wrap items-center gap-2" data-testid={`tier-picker-${photo.id}`}>
                  <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-medium mr-1">Show version:</span>
                  {availableTiers.map(({ tier }) => {
                    const isActive = tier === activeTier;
                    return (
                      <button
                        key={tier}
                        type="button"
                        onClick={() => {
                          setSelectedTier((prev) => ({ ...prev, [photo.id]: tier }));
                          if (tier === "hd") markRenderSeen(hdKey);
                          if (tier === "ultra") markRenderSeen(ultraKey);
                        }}
                        className={cn(
                          "inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full border transition-all",
                          isActive ? tierPillActiveClass[tier] : cn("bg-white", tierPillIdleClass[tier]),
                        )}
                        data-testid={`btn-tier-${tier}-${photo.id}`}
                        aria-pressed={isActive}
                      >
                        <span
                          className={cn(
                            "w-2 h-2 rounded-full",
                            isActive ? "bg-white/80" : tierBadgeClass[tier],
                          )}
                        />
                        {tierLabel[tier]}
                      </button>
                    );
                  })}
                  <span className="text-[11px] text-muted-foreground ml-auto hidden sm:inline">
                    All versions are kept — switch any time.
                  </span>
                </div>
              )}

              <div className="px-5 py-4 border-t bg-muted/10">
                <PhotoNotesEditor
                  photoId={photo.id}
                  jobId={jobId}
                  initialNotes={photo.userNotes}
                  disabled={photoBusy}
                />
              </div>

              <div className="px-5 py-4 border-t bg-muted/10 space-y-3">
                {/* Decision + Refine bar — one clear primary per state */}
                {hasComparison && canEditPhoto && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-3">
                    {/* Primary decision: Approve (pre-approval) → confirmation chip (after) */}
                    {photo.approved !== 1 ? (
                      <Button
                        onClick={() => handleApprove(photo.id, true)}
                        className="min-h-11 bg-green-600 hover:bg-green-700 text-white border-green-700 font-semibold shadow-sm"
                        data-testid={`btn-approve-${photo.id}`}
                      >
                        <Check className="w-4 h-4 mr-2" />
                        Approve
                      </Button>
                    ) : (
                      <span
                        className="inline-flex items-center gap-1.5 min-h-11 px-3 rounded-md bg-green-100 text-green-800 text-sm font-semibold"
                        data-testid={`label-approved-${photo.id}`}
                      >
                        <Check className="w-4 h-4" /> Approved
                      </span>
                    )}

                    {/* Refine group: regenerate + iPhone-look toggle */}
                    <div className="flex items-center gap-2 sm:pl-3 sm:border-l border-border">
                      <Button
                        variant="outline"
                        onClick={() => handleRegenerate(photo.id)}
                        disabled={regeneratePreview.isPending}
                        className="min-h-11"
                        title="Generate a fresh version using your latest instructions"
                        data-testid={`btn-regenerate-${photo.id}`}
                      >
                        <RefreshCw className={cn("w-4 h-4 mr-2", regeneratePreview.isPending && "animate-spin")} />
                        Regenerate
                      </Button>
                      <label
                        className={cn(
                          "inline-flex items-center gap-2 min-h-11 px-3 rounded-md border bg-white select-none",
                          regeneratePreview.isPending ? "opacity-60 cursor-not-allowed" : "cursor-pointer",
                        )}
                        title="More realistic, shot-on-iPhone look instead of the editorial finish. Toggling regenerates the preview."
                      >
                        <Smartphone className="w-4 h-4 text-muted-foreground" />
                        <span className="text-sm font-medium">iPhone look</span>
                        <Switch
                          checked={photo.iphoneStyle === 1}
                          onCheckedChange={(v) => handleRegenerate(photo.id, v)}
                          disabled={regeneratePreview.isPending}
                          aria-label="Shot-on-iPhone look"
                          data-testid={`switch-iphone-${photo.id}`}
                        />
                      </label>
                    </div>

                    {/* Export + overflow, pushed to the right */}
                    <div className="flex items-center gap-2 ml-auto">
                      {exportControl}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-11 w-11"
                            aria-label="More actions"
                            data-testid={`btn-more-${photo.id}`}
                          >
                            <MoreHorizontal className="w-4 h-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuLabel>More</DropdownMenuLabel>
                          <DropdownMenuSeparator />
                          {photo.approved === 1 && (
                            <DropdownMenuItem
                              onClick={() => handleApprove(photo.id, false)}
                              data-testid={`menu-unapprove-${photo.id}`}
                            >
                              <X className="w-4 h-4 mr-2" /> Undo approval
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem
                            onClick={() => handleRegenerate(photo.id, false)}
                            data-testid={`menu-regen-editorial-${photo.id}`}
                          >
                            <RefreshCw className="w-4 h-4 mr-2" /> Regenerate · editorial look
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => handleRegenerate(photo.id, true)}
                            data-testid={`menu-regen-iphone-${photo.id}`}
                          >
                            <Smartphone className="w-4 h-4 mr-2" /> Regenerate · iPhone look
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>
                )}

                {/* Improve quality — primary action after approval, with credit context */}
                {hasComparison && canEditPhoto && photo.approved === 1 && (!photo.finalPath || !photo.ultraPath) && (
                  <div className="rounded-xl border bg-card p-3" data-testid={`quality-panel-${photo.id}`}>
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                        <Sparkles className="w-4 h-4 text-primary" /> Improve quality
                      </span>
                      <span className="text-xs text-muted-foreground">
                        You have{" "}
                        <span className="font-semibold text-foreground">
                          {creditsQuery.data?.credits ?? 0}
                        </span>{" "}
                        credits
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!photo.finalPath && (
                        <Button
                          onClick={() => handleGeneratePhotoFinal(photo.id)}
                          disabled={generatePhotoFinal.isPending}
                          className="min-h-11 font-semibold"
                          data-testid={`btn-generate-final-${photo.id}`}
                        >
                          {generatePhotoFinal.isPending ? (
                            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                          ) : (
                            <Sparkles className="w-4 h-4 mr-2" />
                          )}
                          Generate HD
                          <span className="ml-1.5 text-xs font-normal opacity-80">2 credits</span>
                        </Button>
                      )}
                      {!photo.ultraPath && (
                        <Button
                          variant="outline"
                          onClick={() => handleGeneratePhotoUltra(photo.id)}
                          disabled={generatePhotoUltra.isPending}
                          className="min-h-11 text-amber-800 border-amber-300 hover:bg-amber-50"
                          data-testid={`btn-generate-ultra-${photo.id}`}
                        >
                          {generatePhotoUltra.isPending ? (
                            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                          ) : (
                            <Sparkles className="w-4 h-4 mr-2" />
                          )}
                          Generate Ultra
                          <span className="ml-1.5 text-xs font-normal opacity-80">4 credits</span>
                        </Button>
                      )}
                    </div>
                    <p className="mt-2 text-[11px] text-muted-foreground">
                      Higher-resolution final renders. Your approved preview stays available.
                    </p>
                  </div>
                )}

                {/* Export-only row when the card isn't editable (e.g. processing) but a render exists */}
                {(!hasComparison || !canEditPhoto) && exportControl && (
                  <div className="flex justify-end">{exportControl}</div>
                )}
              </div>

              {photo.previousPreviews && photo.previousPreviews.length > 0 && (
                <div className="px-5 py-4 border-t bg-muted/10">
                  <div className="flex items-center justify-between mb-3">
                    <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                      <span className="flex items-center justify-center w-6 h-6 rounded-full bg-primary/15 text-primary">
                        <RefreshCw className="w-3 h-3" />
                      </span>
                      Previous versions
                      <span className="text-muted-foreground font-normal">
                        ({photo.previousPreviews.length})
                      </span>
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      Click to view full size
                    </span>
                  </div>
                  <div className="flex gap-3 overflow-x-auto pb-1 -mx-1 px-1">
                    {[...photo.previousPreviews]
                      .map((path, i) => ({ path, version: i + 1 }))
                      .reverse()
                      .map(({ path, version }) => (
                        <div
                          key={`${photo.id}-prev-${version}`}
                          className="shrink-0 flex flex-col gap-1.5"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setZoomedPhoto({
                                beforePath: photo.originalPath,
                                afterPath: path,
                                name: `${photo.originalName} — v${version}`,
                                tier: "preview",
                                view: "after",
                              })
                            }
                            className="group relative w-32 h-24 rounded-lg overflow-hidden border border-border hover:border-primary/60 hover:shadow-md transition-all"
                            title={`Version ${version}`}
                            data-testid={`prev-version-${photo.id}-${version}`}
                          >
                            <AuthImage
                              path={path}
                              alt={`Version ${version}`}
                              className="w-full h-full object-cover"
                              loading="lazy"
                            />
                            <span className="absolute bottom-1 left-1 bg-background/85 backdrop-blur px-1.5 py-0.5 rounded text-[10px] font-mono font-medium">
                              v{version}
                            </span>
                            <span className="absolute inset-0 flex items-center justify-center bg-background/0 group-hover:bg-background/40 transition-colors">
                              <Maximize2 className="w-4 h-4 text-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
                            </span>
                          </button>
                          <div className="flex gap-1 w-32">
                            <button
                              type="button"
                              onClick={() => handleRestorePreview(photo.id, path)}
                              disabled={photoBusy || restorePreview.isPending}
                              className="flex-1 inline-flex items-center justify-center gap-1 min-h-9 text-[11px] font-semibold px-2 rounded-md bg-primary text-primary-foreground border border-primary-border hover:bg-primary/90 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:opacity-50 disabled:cursor-not-allowed"
                              title="Make this version the current preview"
                              data-testid={`btn-restore-${photo.id}-${version}`}
                            >
                              <Undo2 className="w-3 h-3" />
                              Use this
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeletePreviewVersion(photo.id, path)}
                              disabled={photoBusy || deletePreviewVersion.isPending}
                              className="inline-flex items-center justify-center min-h-9 px-2.5 rounded-md border border-destructive/30 text-destructive hover:bg-destructive/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive focus-visible:ring-offset-1 disabled:opacity-50 disabled:cursor-not-allowed"
                              title="Discard this version"
                              aria-label={`Discard version ${version}`}
                              data-testid={`btn-discard-version-${photo.id}-${version}`}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          );
          };
          return (
            <>
              {recent.map((photo, idx) => renderCard(photo, idx))}
              {older.length > 0 && (
                <details className="group rounded-2xl border bg-muted/20 overflow-hidden" data-testid="older-photos-section">
                  <summary className="cursor-pointer list-none px-6 py-4 flex items-center justify-between hover:bg-muted/40 transition-colors">
                    <div className="flex items-center gap-3">
                      <span className="flex items-center justify-center w-8 h-8 rounded-full bg-primary/10 text-primary">
                        <ChevronRight className="w-4 h-4 transition-transform group-open:rotate-90" />
                      </span>
                      <div>
                        <p className="font-serif text-lg text-foreground">
                          {older.length} other photo{older.length === 1 ? "" : "s"}
                        </p>
                        <p className="text-xs text-muted-foreground">Click to expand and view the other photos in this project.</p>
                      </div>
                    </div>
                    <div className="hidden sm:flex items-center gap-2">
                      {older.slice(0, 6).map((p) => {
                        const thumb = p.finalPath ?? p.previewPath ?? p.originalPath;
                        return (
                          <div key={p.id} className="w-10 h-10 rounded-md overflow-hidden border bg-muted shrink-0">
                            <AuthImage path={thumb} alt="" className="w-full h-full object-cover" />
                          </div>
                        );
                      })}
                      {older.length > 6 && (
                        <span className="text-xs text-muted-foreground font-medium ml-1">+{older.length - 6}</span>
                      )}
                    </div>
                  </summary>
                  <div className="border-t bg-background/50 p-6 flex flex-col gap-10">
                    {older.map((photo, idx) => renderCard(photo, recent.length + idx))}
                  </div>
                </details>
              )}
            </>
          );
        })()}

        {Array.isArray(archivedPhotos) && archivedPhotos.length > 0 && (
          <details className="group rounded-2xl border bg-muted/20 overflow-hidden" data-testid="archived-photos-section">
            <summary className="cursor-pointer list-none px-6 py-4 flex items-center justify-between hover:bg-muted/40 transition-colors">
              <div className="flex items-center gap-3">
                <span className="flex items-center justify-center w-8 h-8 rounded-full bg-primary/10 text-primary">
                  <Archive className="w-4 h-4" />
                </span>
                <div>
                  <p className="font-serif text-lg text-foreground">
                    {archivedPhotos.length} archived photo{archivedPhotos.length === 1 ? "" : "s"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Archived photos are hidden from your project and skipped when staging. Restore one to bring it back.
                  </p>
                </div>
              </div>
              <ChevronRight className="w-5 h-5 text-muted-foreground transition-transform group-open:rotate-90" />
            </summary>
            <div className="border-t bg-background/50 p-6 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
              {archivedPhotos.map((p) => {
                const thumb = p.finalPath ?? p.previewPath ?? p.originalPath;
                return (
                  <div
                    key={p.id}
                    className="rounded-xl border bg-card overflow-hidden flex flex-col"
                    data-testid={`archived-photo-${p.id}`}
                  >
                    <div className="aspect-[3/2] bg-muted">
                      <AuthImage path={thumb} alt={p.originalName} className="w-full h-full object-cover" />
                    </div>
                    <div className="p-3 flex flex-col gap-2">
                      <p className="text-xs text-muted-foreground truncate" title={p.originalName}>
                        {p.originalName}
                      </p>
                      {canMutatePhotos && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleUnarchivePhoto(p.id)}
                          disabled={unarchivePhoto.isPending}
                          className="w-full"
                          data-testid={`btn-unarchive-photo-${p.id}`}
                        >
                          <ArchiveRestore className="w-4 h-4 mr-2" />
                          Restore
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </details>
        )}

        {canMutatePhotos &&
          job.photos.some((p) => p.status === "uploaded" || p.status === "error") && (
            <div className="rounded-2xl border border-primary/20 bg-primary/5 px-6 py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 animate-in fade-in slide-in-from-bottom-2">
              <div className="min-w-0">
                <p className="font-serif text-lg text-foreground">
                  {job.photos.filter((p) => p.status === "uploaded" || p.status === "error").length} photo
                  {job.photos.filter((p) => p.status === "uploaded" || p.status === "error").length === 1 ? "" : "s"} ready to be staged
                </p>
                <p className="text-sm text-muted-foreground inline-flex items-center gap-1.5">
                  <Lightbulb className="w-3.5 h-3.5 text-primary/80" />
                  Add specific instructions on each photo if you want, then start the analysis.
                </p>
              </div>
              <Button
                size="lg"
                onClick={handleGeneratePreviews}
                disabled={generatePreviews.isPending}
                className="shadow-sm shrink-0"
                data-testid="btn-generate-previews-inline"
              >
                <Wand2 className="w-4 h-4 mr-2" />
                Analyze and make it better
              </Button>
            </div>
          )}

        {canMutatePhotos && (
          <div
            role="button"
            tabIndex={0}
            onClick={() => !uploading && fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if ((e.key === "Enter" || e.key === " ") && !uploading) {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragEnter={(e) => {
              if (uploading) return;
              if (!Array.from(e.dataTransfer.types).includes("Files")) return;
              e.preventDefault();
              dragDepthRef.current += 1;
              setIsDragging(true);
            }}
            onDragOver={(e) => {
              if (uploading) return;
              if (!Array.from(e.dataTransfer.types).includes("Files")) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }}
            onDragLeave={(e) => {
              if (uploading) return;
              e.preventDefault();
              dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
              if (dragDepthRef.current === 0) setIsDragging(false);
            }}
            onDrop={(e) => {
              if (uploading) return;
              e.preventDefault();
              dragDepthRef.current = 0;
              setIsDragging(false);
              if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                const dropped = Array.from(e.dataTransfer.files);
                const dt = new DataTransfer();
                dropped.forEach((f) => dt.items.add(f));
                handleAddFiles(dt.files);
              }
            }}
            className={cn(
              "rounded-2xl border-2 border-dashed transition-colors flex flex-col items-center justify-center py-16 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
              uploading && "opacity-50 cursor-not-allowed",
              isDragging
                ? "border-primary bg-primary/10 text-primary"
                : "border-muted-foreground/30 hover:border-primary/50 hover:bg-primary/5 text-muted-foreground hover:text-primary",
            )}
            data-testid="btn-add-photos-tile"
          >
            {uploading ? (
              <Loader2 className="w-10 h-10 animate-spin mb-3" />
            ) : (
              <UploadCloud className="w-10 h-10 mb-3" />
            )}
            <span className="font-medium">
              {uploading
                ? "Uploading..."
                : isDragging
                ? "Drop the photos here"
                : "Add more photos"}
            </span>
            <span className="text-xs mt-1">
              {isDragging ? "Release to upload" : `${job.photos.length}/10 — or drag and drop here`}
            </span>
          </div>
        )}
      </div>

      <Dialog open={!!zoomedPhoto} onOpenChange={(open) => !open && setZoomedPhoto(null)}>
        <DialogContent
          className="max-w-[95vw] max-h-[95vh] w-auto p-0 bg-black/95 border-none overflow-hidden"
          onKeyDown={(e) => {
            if (!zoomedPhoto) return;
            const sortedNav = job ? [...job.photos].sort((a, b) => b.id - a.id) : [];
            const idx = zoomedPhoto.photoId !== undefined ? sortedNav.findIndex((p) => p.id === zoomedPhoto.photoId) : -1;
            const stepNav = (delta: 1 | -1) => {
              if (idx < 0) return;
              const isAfterNow = zoomedPhoto.view === "after";
              const canAfter = !!zoomedPhoto.afterPath;
              if (delta === 1) {
                if (!isAfterNow && canAfter) {
                  setZoomedPhoto({ ...zoomedPhoto, view: "after" });
                  return;
                }
                const next = sortedNav[idx + 1];
                if (!next) return;
                const nextTier: "preview" | "hd" | "ultra" | null = next.ultraPath ? "ultra" : next.finalPath ? "hd" : next.previewPath ? "preview" : null;
                const nextAfter = next.ultraPath ?? next.finalPath ?? next.previewPath;
                setZoomedPhoto({
                  beforePath: next.originalPath,
                  afterPath: nextAfter ?? null,
                  name: next.originalName,
                  tier: nextTier,
                  view: "before",
                  photoId: next.id,
                });
              } else {
                if (isAfterNow) {
                  setZoomedPhoto({ ...zoomedPhoto, view: "before" });
                  return;
                }
                const prev = sortedNav[idx - 1];
                if (!prev) return;
                const prevTier: "preview" | "hd" | "ultra" | null = prev.ultraPath ? "ultra" : prev.finalPath ? "hd" : prev.previewPath ? "preview" : null;
                const prevAfter = prev.ultraPath ?? prev.finalPath ?? prev.previewPath;
                setZoomedPhoto({
                  beforePath: prev.originalPath,
                  afterPath: prevAfter ?? null,
                  name: prev.originalName,
                  tier: prevTier,
                  view: prevAfter ? "after" : "before",
                  photoId: prev.id,
                });
              }
            };
            if (e.key === "ArrowLeft") { e.preventDefault(); stepNav(-1); }
            else if (e.key === "ArrowRight") { e.preventDefault(); stepNav(1); }
          }}
        >
          <DialogTitle className="sr-only">{zoomedPhoto?.name ?? "Preview"}</DialogTitle>
          {zoomedPhoto && (() => {
            const isAfter = zoomedPhoto.view === "after";
            const currentPath = isAfter ? (zoomedPhoto.afterPath ?? zoomedPhoto.beforePath) : zoomedPhoto.beforePath;
            const canSwitch = !!zoomedPhoto.afterPath;
            const toggleView = () => canSwitch && setZoomedPhoto({ ...zoomedPhoto, view: isAfter ? "before" : "after" });
            const sortedNav = job ? [...job.photos].sort((a, b) => b.id - a.id) : [];
            const idx = zoomedPhoto.photoId !== undefined ? sortedNav.findIndex((p) => p.id === zoomedPhoto.photoId) : -1;
            const hasPrev = idx >= 0 && (isAfter || idx > 0);
            const hasNext = idx >= 0 && ((!isAfter && canSwitch) || idx < sortedNav.length - 1);
            const goTo = (delta: 1 | -1) => {
              if (idx < 0) return;
              if (delta === 1) {
                if (!isAfter && canSwitch) {
                  setZoomedPhoto({ ...zoomedPhoto, view: "after" });
                  return;
                }
                const next = sortedNav[idx + 1];
                if (!next) return;
                const nextTier: "preview" | "hd" | "ultra" | null = next.ultraPath ? "ultra" : next.finalPath ? "hd" : next.previewPath ? "preview" : null;
                const nextAfter = next.ultraPath ?? next.finalPath ?? next.previewPath;
                setZoomedPhoto({
                  beforePath: next.originalPath,
                  afterPath: nextAfter ?? null,
                  name: next.originalName,
                  tier: nextTier,
                  view: "before",
                  photoId: next.id,
                });
              } else {
                if (isAfter) {
                  setZoomedPhoto({ ...zoomedPhoto, view: "before" });
                  return;
                }
                const prev = sortedNav[idx - 1];
                if (!prev) return;
                const prevTier: "preview" | "hd" | "ultra" | null = prev.ultraPath ? "ultra" : prev.finalPath ? "hd" : prev.previewPath ? "preview" : null;
                const prevAfter = prev.ultraPath ?? prev.finalPath ?? prev.previewPath;
                setZoomedPhoto({
                  beforePath: prev.originalPath,
                  afterPath: prevAfter ?? null,
                  name: prev.originalName,
                  tier: prevTier,
                  view: prevAfter ? "after" : "before",
                  photoId: prev.id,
                });
              }
            };
            return (
              <div className="relative flex items-center justify-center">
                <AuthImage
                  path={currentPath}
                  alt={zoomedPhoto.name}
                  className="max-w-[95vw] max-h-[95vh] w-auto h-auto object-contain"
                />
                <div className="absolute top-3 left-4 flex items-center gap-2">
                  {canSwitch ? (
                    <div className="inline-flex rounded-md overflow-hidden border border-white/20 backdrop-blur-sm">
                      <button
                        type="button"
                        onClick={() => !isAfter ? undefined : toggleView()}
                        className={cn("text-xs px-3 py-1.5 tracking-wide uppercase text-white transition-colors", !isAfter ? "bg-black/70" : "bg-black/30 hover:bg-black/50")}
                        data-testid="btn-zoom-view-before"
                      >
                        Before
                      </button>
                      <button
                        type="button"
                        onClick={() => isAfter ? undefined : toggleView()}
                        className={cn("text-xs px-3 py-1.5 tracking-wide uppercase text-white transition-colors", isAfter ? "bg-primary" : "bg-black/30 hover:bg-black/50")}
                        data-testid="btn-zoom-view-after"
                      >
                        After
                      </button>
                    </div>
                  ) : (
                    <span className="bg-black/60 text-white text-xs px-3 py-1.5 rounded backdrop-blur-sm tracking-wide uppercase">
                      Before
                    </span>
                  )}
                  <span className="bg-black/60 text-white text-xs px-3 py-1.5 rounded backdrop-blur-sm tracking-wide">
                    {zoomedPhoto.name}
                  </span>
                  {idx >= 0 && sortedNav.length > 1 && (
                    <span className="bg-black/60 text-white/80 text-xs px-3 py-1.5 rounded backdrop-blur-sm tracking-wide font-mono">
                      {idx + 1} / {sortedNav.length}
                    </span>
                  )}
                </div>
                {isAfter && (zoomedPhoto.tier === "hd" || zoomedPhoto.tier === "ultra") && (
                  <div className="absolute bottom-3 right-4 text-[11px] text-white/85 drop-shadow-md tracking-wider uppercase">
                    Virtually staged photo
                  </div>
                )}
                {isAfter && zoomedPhoto.tier && (
                  <div className="absolute bottom-3 left-4">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 text-[11px] text-white px-2.5 py-1 rounded backdrop-blur-sm tracking-wider uppercase font-semibold shadow-sm",
                        zoomedPhoto.tier === "ultra"
                          ? "bg-gradient-to-r from-amber-600 to-amber-700"
                          : zoomedPhoto.tier === "hd"
                            ? "bg-primary"
                            : "bg-slate-700",
                      )}
                    >
                      {zoomedPhoto.tier === "ultra" ? "Ultra" : zoomedPhoto.tier === "hd" ? "HD" : "Preview"}
                    </span>
                  </div>
                )}
                {idx >= 0 && sortedNav.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => goTo(-1)}
                      disabled={!hasPrev}
                      className="absolute left-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/60 text-white hover:bg-black/80 flex items-center justify-center transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                      title="Previous photo"
                      data-testid="btn-zoom-prev-photo"
                    >
                      <ChevronLeft className="w-6 h-6" />
                    </button>
                    <button
                      type="button"
                      onClick={() => goTo(1)}
                      disabled={!hasNext}
                      className="absolute right-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/60 text-white hover:bg-black/80 flex items-center justify-center transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                      title="Next photo"
                      data-testid="btn-zoom-next-photo"
                    >
                      <ChevronRight className="w-6 h-6" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setZoomedPhoto(null)}
                  className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/60 text-white hover:bg-black/80 flex items-center justify-center transition-colors"
                  title="Close"
                  data-testid="btn-zoom-close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>
      {isAdmin && (
        <ShareProjectDialog
          open={shareOpen}
          onOpenChange={setShareOpen}
          onConfirm={handleShareConfirm}
          isPending={shareProjectMut.isPending}
        />
      )}
    </Layout>
  );
}

function ShareProjectDialog({
  open,
  onOpenChange,
  onConfirm,
  isPending,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onConfirm: (email: string) => void;
  isPending: boolean;
}) {
  const { data: users, isLoading } = useAdminListUsers();
  const [query, setQuery] = useState("");
  const [selectedEmail, setSelectedEmail] = useState<string | null>(null);

  // Reset internal state every time the dialog reopens so the admin
  // always starts from a clean search box.
  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedEmail(null);
    }
  }, [open]);

  const filtered = useMemo(() => {
    type UserWithEmail = { id: string; email: string };
    const list: UserWithEmail[] = (users ?? [])
      .filter((u) => typeof u.email === "string" && u.email.length > 0)
      .map((u) => ({ id: u.id, email: u.email as string }));
    const q = query.trim().toLowerCase();
    if (!q) return list.slice(0, 50);
    return list.filter((u) => u.email.toLowerCase().includes(q)).slice(0, 50);
  }, [users, query]);

  const exactMatch = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    return (users ?? []).find((u) => (u.email ?? "").toLowerCase() === q) ?? null;
  }, [users, query]);

  const effectiveEmail = selectedEmail ?? (exactMatch?.email ?? null);
  const canConfirm = !!effectiveEmail && !isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md p-0 gap-0 overflow-hidden">
        <div className="p-5 border-b">
          <DialogTitle className="font-serif text-xl">Share project</DialogTitle>
          <p className="text-sm text-muted-foreground mt-1">
            Pick a Stagify user. A full copy of this project will appear in
            their account.
          </p>
        </div>
        <div className="p-4 space-y-3">
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedEmail(null);
            }}
            placeholder="Type a name or email…"
            className="w-full px-3 py-2 text-sm border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
            data-testid="input-share-search"
          />
          <div className="border rounded-md max-h-72 overflow-y-auto bg-card">
            {isLoading ? (
              <div className="px-3 py-4 text-sm text-muted-foreground">
                Loading users…
              </div>
            ) : filtered.length === 0 ? (
              <div className="px-3 py-4 text-sm text-muted-foreground">
                No matching users. They must sign in once before they can
                receive a shared project.
              </div>
            ) : (
              <ul className="divide-y">
                {filtered.map((u) => {
                  const isSelected = effectiveEmail === u.email;
                  return (
                    <li key={u.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedEmail(u.email);
                          setQuery(u.email);
                        }}
                        className={cn(
                          "w-full text-left px-3 py-2 text-sm transition-colors hover:bg-accent flex items-center justify-between gap-3",
                          isSelected && "bg-primary/10 hover:bg-primary/15",
                        )}
                        data-testid={`share-user-option-${u.id}`}
                      >
                        <span className="truncate">{u.email}</span>
                        {isSelected && (
                          <Check className="w-4 h-4 text-primary shrink-0" />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {effectiveEmail && (
            <p className="text-xs text-muted-foreground">
              This project will be copied to{" "}
              <span className="font-medium text-foreground">{effectiveEmail}</span>.
            </p>
          )}
        </div>
        <div className="px-4 py-3 border-t bg-muted/30 flex items-center justify-end gap-2">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isPending}
            data-testid="btn-share-cancel"
          >
            Cancel
          </Button>
          <Button
            onClick={() => effectiveEmail && onConfirm(effectiveEmail)}
            disabled={!canConfirm}
            data-testid="btn-share-confirm"
          >
            {isPending ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            ) : (
              <Share2 className="w-4 h-4 mr-2" />
            )}
            Share project
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
