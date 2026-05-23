import { Layout } from "@/components/layout";
import {
  useListJobs,
  useDeleteJob,
  useGetMyCredits,
  useAdminAddExample,
  useAdminAssignHomepageSlot,
  useAdminShareProject,
  useAdminListUsers,
  getListJobsQueryKey,
  getGetJobQueryKey,
  getJob,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { format } from "date-fns";
import { useEffect, useMemo, useState } from "react";
import { Plus, ImageIcon, Clock, CheckCircle2, AlertCircle, Trash2, UploadCloud, Wand2, Download, Sparkles, Eye, Shield, Share2, Check, Loader2 } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { track } from "@/lib/analytics";
import { OnboardingTour } from "@/components/onboarding-tour";
import { DemoModal } from "@/components/demo-modal";

type HomepageSlot =
  | "hero_before"
  | "hero_after"
  | "tour_1"
  | "tour_2"
  | "tour_3"
  | "tour_4"
  | "tour_5";

export function Home() {
  const { data: jobs, isLoading, isError } = useListJobs();
  const deleteJob = useDeleteJob();
  const credits = useGetMyCredits();
  const isAdmin = credits.data?.isAdmin === true;
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [demoOpen, setDemoOpen] = useState(false);
  const [shareJobId, setShareJobId] = useState<number | null>(null);
  const addExampleMut = useAdminAddExample();
  const assignSlotMut = useAdminAssignHomepageSlot();
  const shareMut = useAdminShareProject();
  const isFirstVisit = !isLoading && (!jobs || jobs.length === 0);

  // Lazy-fetch a project and return the ID of the FIRST photo that is
  // ready to publish (approved if any approved photos exist, otherwise
  // any photo with a preview). Returns null when nothing is publishable.
  const pickPublishablePhotoId = async (jobId: number): Promise<number | null> => {
    const job = await queryClient.fetchQuery({
      queryKey: getGetJobQueryKey(jobId),
      queryFn: () => getJob(jobId),
    });
    const photos = job?.photos ?? [];
    const approved = photos.find((p) => p.approved === 1 && p.previewPath);
    if (approved) return approved.id;
    const anyPreview = photos.find((p) => p.previewPath);
    return anyPreview?.id ?? null;
  };

  const handleAssignSlot = async (jobId: number, slot: HomepageSlot) => {
    try {
      const photoId = await pickPublishablePhotoId(jobId);
      if (!photoId) {
        toast({
          variant: "destructive",
          title: "Nothing to publish yet",
          description: "Generate and approve at least one photo first.",
        });
        return;
      }
      await assignSlotMut.mutateAsync({ slot, data: { photoId } });
      toast({ title: "Assigned to homepage", description: slot.replace("_", " ") });
    } catch (e: unknown) {
      const msg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ??
        "Please try again.";
      toast({ variant: "destructive", title: "Could not assign", description: msg });
    }
  };

  const handleAddToExamples = async (jobId: number) => {
    try {
      const photoId = await pickPublishablePhotoId(jobId);
      if (!photoId) {
        toast({
          variant: "destructive",
          title: "Nothing to publish yet",
          description: "Generate and approve at least one photo first.",
        });
        return;
      }
      await addExampleMut.mutateAsync({ data: { photoId } });
      toast({ title: "Added to Examples gallery" });
    } catch (e: unknown) {
      const msg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ??
        "Please try again.";
      toast({ variant: "destructive", title: "Could not add", description: msg });
    }
  };

  const handleShareConfirm = async (email: string) => {
    if (shareJobId == null) return;
    try {
      const res = await shareMut.mutateAsync({
        jobId: shareJobId,
        data: { targetEmail: email.trim() },
      });
      toast({
        title: "Project shared",
        description: `Copied ${res.photoCount} photo${res.photoCount === 1 ? "" : "s"} to ${res.targetEmail ?? "the user"}.`,
      });
      setShareJobId(null);
    } catch (e: unknown) {
      const msg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ??
        "Please try again.";
      toast({ variant: "destructive", title: "Could not share", description: msg });
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("checkout") === "success") {
      track("purchase_completed");
      toast({ title: "Payment received", description: "Your credits have been added." });
      params.delete("checkout");
      const qs = params.toString();
      window.history.replaceState({}, "", window.location.pathname + (qs ? `?${qs}` : ""));
    } else if (params.get("checkout") === "cancel") {
      toast({ title: "Checkout cancelled", description: "No charge was made." });
      params.delete("checkout");
      const qs = params.toString();
      window.history.replaceState({}, "", window.location.pathname + (qs ? `?${qs}` : ""));
    }
  }, [toast]);

  const handleDelete = async (e: React.MouseEvent, id: number, name: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (!confirm(`Delete the project "${name}"? This action cannot be undone.`)) return;
    try {
      await deleteJob.mutateAsync({ id });
      queryClient.invalidateQueries({ queryKey: getListJobsQueryKey() });
      toast({ title: "Project deleted" });
    } catch {
      toast({ variant: "destructive", title: "Error", description: "Could not delete the project." });
    }
  };

  const getStatusBadge = (
    status: string,
    photoCount: number,
    approvedPhotoCount: number,
  ) => {
    switch (status) {
      case "draft":
        return <Badge variant="secondary" className="font-normal">Draft</Badge>;
      case "analyzing":
      case "finalizing":
        return <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-200 font-normal"><Clock className="w-3 h-3 mr-1" /> Processing</Badge>;
      case "previews_ready":
        if (photoCount > 0 && approvedPhotoCount === photoCount) {
          return <Badge variant="outline" className="bg-green-50 text-green-700 border-green-200 font-normal"><CheckCircle2 className="w-3 h-3 mr-1" /> All approved</Badge>;
        }
        if (approvedPhotoCount > 0) {
          return <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200 font-normal"><ImageIcon className="w-3 h-3 mr-1" /> {approvedPhotoCount}/{photoCount} approved</Badge>;
        }
        return <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200 font-normal"><ImageIcon className="w-3 h-3 mr-1" /> Previews ready</Badge>;
      case "finals_ready":
        return <Badge variant="outline" className="bg-green-50 text-green-700 border-green-200 font-normal"><CheckCircle2 className="w-3 h-3 mr-1" /> Completed</Badge>;
      case "error":
        return <Badge variant="destructive" className="font-normal"><AlertCircle className="w-3 h-3 mr-1" /> Error</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  return (
    <Layout>
      <OnboardingTour enabled={isFirstVisit} />
      <DemoModal open={demoOpen} onClose={() => setDemoOpen(false)} />
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-12">
        <div>
          <h1 className="text-4xl mb-2 text-foreground">Your projects</h1>
          <p className="text-muted-foreground font-sans">Manage your listing photos and create new staged versions.</p>
        </div>
        <Link href="/app/jobs/new" className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/90 h-11 px-8 py-2" data-testid="button-create-new">
          <Plus className="w-4 h-4" />
          New project
        </Link>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => (
            <div key={i} className="rounded-xl border bg-card p-6 shadow-sm flex flex-col gap-4">
              <Skeleton className="h-6 w-2/3" />
              <div className="flex gap-2">
                <Skeleton className="h-5 w-16" />
                <Skeleton className="h-5 w-24" />
              </div>
              <Skeleton className="h-4 w-32 mt-4" />
            </div>
          ))}
        </div>
      ) : isError ? (
        <div className="text-center py-20 bg-muted/30 rounded-2xl border border-dashed">
          <AlertCircle className="w-10 h-10 text-muted-foreground mx-auto mb-4 opacity-50" />
          <h3 className="text-lg font-medium text-foreground mb-1">Something went wrong</h3>
          <p className="text-muted-foreground">Could not load your projects. Please try again later.</p>
        </div>
      ) : !jobs || jobs.length === 0 ? (
        <div className="flex-1 space-y-8">
          <div className="bg-gradient-to-br from-primary/5 via-background to-muted/30 border rounded-2xl p-10 md:p-14 shadow-sm">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-primary bg-primary/10 px-3 py-1 rounded-full mb-5">
                <Sparkles className="w-3.5 h-3.5" /> Welcome to Stagify
              </div>
              <h2 className="text-3xl md:text-4xl font-serif text-foreground mb-4">
                Stage your first listing in 3 minutes
              </h2>
              <p className="text-muted-foreground text-base md:text-lg mb-8 leading-relaxed">
                Upload phone photos of an empty or cluttered room. Our AI fills it with magazine-worthy
                furniture, keeps walls and windows untouched, and gives you MLS-ready images with the
                "Virtually staged" disclosure.
              </p>
              <div className="flex flex-wrap gap-3">
                <Link
                  href="/app/jobs/new"
                  className="inline-flex items-center gap-2 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors h-12 px-6 font-medium shadow-sm"
                  data-testid="button-create-first"
                >
                  <Plus className="w-4 h-4" /> Create your first project
                </Link>
                <button
                  type="button"
                  onClick={() => setDemoOpen(true)}
                  className="inline-flex items-center gap-2 rounded-md border bg-white hover:bg-accent transition-colors h-12 px-6 font-medium text-foreground"
                  data-testid="button-view-demo"
                >
                  <Eye className="w-4 h-4" /> View demo room
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              { icon: UploadCloud, title: "1 · Upload your photos", body: "Drag and drop room photos from your phone. JPG, PNG, HEIC — all supported." },
              { icon: Wand2, title: "2 · Approve the previews", body: "We generate quick low-res previews. Approve the ones you love, regenerate the rest." },
              { icon: Download, title: "3 · Download high-res", body: "Get final 1024×1024 staged images with the disclosure watermark, ready for your listing." },
            ].map((step, i) => (
              <div key={i} className="bg-white border rounded-xl p-6 shadow-sm">
                <div className="w-10 h-10 rounded-full bg-primary/10 text-primary flex items-center justify-center mb-4">
                  <step.icon className="w-5 h-5" />
                </div>
                <h3 className="font-serif text-lg mb-1.5 text-foreground">{step.title}</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">{step.body}</p>
              </div>
            ))}
          </div>

          <div className="text-center text-sm text-muted-foreground">
            <Sparkles className="w-4 h-4 inline mr-1 text-primary" />
            You have <strong className="text-foreground">5 free credits</strong> as a welcome gift — that's 5 staged photos on us.
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {jobs.map((job) => (
            <div key={job.id} className="relative group">
              <Link href={`/app/jobs/${job.id}`} className="block rounded-xl border bg-card p-6 shadow-sm hover:shadow-md transition-all duration-300 hover:border-primary/20 flex flex-col" data-testid={`card-job-${job.id}`}>
                <div className="flex justify-between items-start mb-4 gap-3">
                  <h3 className="font-serif text-xl font-medium group-hover:text-primary transition-colors line-clamp-1 pr-10" title={job.name}>{job.name}</h3>
                  {getStatusBadge(job.status, job.photoCount, job.approvedPhotoCount ?? 0)}
                </div>
                <div className="mt-auto pt-6 flex items-center text-sm text-muted-foreground">
                  <div className="flex items-center gap-1.5 mr-6">
                    <ImageIcon className="w-4 h-4 opacity-70" />
                    <span>{job.photoCount} {job.photoCount === 1 ? 'photo' : 'photos'}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Clock className="w-4 h-4 opacity-70" />
                    <span>{format(new Date(job.createdAt), "MMM d, yyyy")}</span>
                  </div>
                </div>
              </Link>
              <div className="absolute bottom-5 right-5 flex items-center gap-1">
                {isAdmin && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                        }}
                        className="w-9 h-9 rounded-full bg-white border border-transparent text-muted-foreground hover:text-primary hover:border-primary/30 hover:bg-primary/5 flex items-center justify-center transition-colors opacity-0 group-hover:opacity-100 focus:opacity-100"
                        title="Admin actions"
                        data-testid={`btn-admin-actions-${job.id}`}
                      >
                        <Shield className="w-4 h-4" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="w-60"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                    >
                      <DropdownMenuItem
                        onSelect={() => setShareJobId(job.id)}
                        data-testid={`menu-share-${job.id}`}
                      >
                        <Share2 className="w-4 h-4 mr-2" />
                        Share project…
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuLabel>Homepage hero</DropdownMenuLabel>
                      <DropdownMenuItem onSelect={() => handleAssignSlot(job.id, "hero_before")}>
                        Use as hero — Before
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => handleAssignSlot(job.id, "hero_after")}>
                        Use as hero — After
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuLabel>Homepage tour</DropdownMenuLabel>
                      {([1, 2, 3, 4, 5] as const).map((n) => (
                        <DropdownMenuItem
                          key={n}
                          onSelect={() => handleAssignSlot(job.id, `tour_${n}` as HomepageSlot)}
                        >
                          Tour slot {n}
                        </DropdownMenuItem>
                      ))}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => handleAddToExamples(job.id)}>
                        Add to Examples gallery
                      </DropdownMenuItem>
                      <div className="px-2 py-1.5 text-[10px] text-muted-foreground">
                        Uses the first approved photo of this project.
                      </div>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                <button
                  type="button"
                  onClick={(e) => handleDelete(e, job.id, job.name)}
                  disabled={deleteJob.isPending}
                  className="w-9 h-9 rounded-full bg-white border border-transparent text-muted-foreground hover:text-destructive hover:border-destructive/30 hover:bg-destructive/5 flex items-center justify-center transition-colors opacity-0 group-hover:opacity-100 focus:opacity-100 disabled:opacity-50"
                  title="Delete project"
                  data-testid={`btn-delete-job-${job.id}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {isAdmin && (
        <ShareProjectDialog
          open={shareJobId != null}
          onOpenChange={(v) => !v && setShareJobId(null)}
          onConfirm={handleShareConfirm}
          isPending={shareMut.isPending}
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
