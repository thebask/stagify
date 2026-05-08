import { useRef, useState } from "react";
import { Layout } from "@/components/layout";
import { useRoute } from "wouter";
import {
  useGetJob,
  useGenerateJobPreviews,
  useGenerateJobFinals,
  useApprovePhoto,
  useRegeneratePhotoPreview,
  useDeletePhoto,
  useAddJobPhoto,
  useCancelJob,
  getGetJobQueryKey,
} from "@workspace/api-client-react";
import { useUpload } from "@workspace/object-storage-web";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, Wand2, Check, RefreshCw, Download, Loader2, Trash2, Plus, UploadCloud, XCircle, Maximize2, X, ChevronLeft, ChevronRight } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { format } from "date-fns";
import { it } from "date-fns/locale";
import { cn } from "@/lib/utils";

// Helper to construct storage URLs
const getImageUrl = (path: string | null) => {
  if (!path) return "";
  // path from DB starts with /objects/
  return `${import.meta.env.BASE_URL}api/storage${path}`;
};

export function JobDetails() {
  const [, params] = useRoute("/app/jobs/:id");
  const jobId = parseInt(params?.id || "0", 10);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: job, isLoading, isError } = useGetJob(jobId, {
    query: {
      enabled: !!jobId,
      queryKey: getGetJobQueryKey(jobId),
      // Poll every 3s if analyzing or finalizing
      refetchInterval: (query) => {
        const status = query.state.data?.status;
        return status === "analyzing" || status === "finalizing" ? 3000 : false;
      }
    }
  });

  const generatePreviews = useGenerateJobPreviews();
  const generateFinals = useGenerateJobFinals();
  const approvePhoto = useApprovePhoto();
  const regeneratePreview = useRegeneratePhotoPreview();
  const deletePhoto = useDeletePhoto();
  const addPhoto = useAddJobPhoto();
  const cancelJob = useCancelJob();

  const handleCancel = async () => {
    if (!confirm("Vuoi davvero interrompere l'elaborazione in corso? Le foto già completate verranno conservate.")) return;
    try {
      await cancelJob.mutateAsync({ id: jobId });
      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      toast({ title: "Elaborazione annullata", description: "Puoi riprovare quando vuoi." });
    } catch (e) {
      toast({ variant: "destructive", title: "Errore", description: "Impossibile annullare." });
    }
  };
  const { uploadFile } = useUpload();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [zoomedPhoto, setZoomedPhoto] = useState<{ beforeUrl: string; afterUrl: string | null; name: string; isFinal: boolean; view: "before" | "after" } | null>(null);

  const handleGeneratePreviews = async () => {
    try {
      await generatePreviews.mutateAsync({ id: jobId });
      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      toast({ title: "Analisi avviata", description: "L'IA sta elaborando le tue foto." });
    } catch (e) {
      toast({ variant: "destructive", title: "Errore", description: "Impossibile avviare la generazione." });
    }
  };

  const handleGenerateFinals = async () => {
    try {
      await generateFinals.mutateAsync({ id: jobId });
      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      toast({ title: "Generazione finali avviata", description: "Creazione rendering ad alta risoluzione in corso." });
    } catch (e) {
      toast({ variant: "destructive", title: "Errore", description: "Impossibile avviare la generazione finali." });
    }
  };

  const handleApprove = async (photoId: number, approved: boolean) => {
    try {
      await approvePhoto.mutateAsync({ id: photoId, data: { approved } });
      // Invalidate to refresh UI immediately
      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
    } catch (e) {
      toast({ variant: "destructive", title: "Errore", description: "Azione non completata." });
    }
  };

  const handleRegenerate = async (photoId: number) => {
    try {
      await regeneratePreview.mutateAsync({ id: photoId });
      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      toast({ title: "Rigenerazione", description: "Nuova proposta in elaborazione." });
    } catch (e) {
      toast({ variant: "destructive", title: "Errore", description: "Impossibile rigenerare." });
    }
  };

  const handleDeletePhoto = async (photoId: number) => {
    if (!confirm("Eliminare questa foto dal progetto?")) return;
    try {
      await deletePhoto.mutateAsync({ id: photoId });
      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      toast({ title: "Foto eliminata" });
    } catch (e) {
      toast({ variant: "destructive", title: "Errore", description: "Impossibile eliminare la foto. Il progetto potrebbe essere in elaborazione." });
    }
  };

  const handleAddFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) {
      toast({ variant: "destructive", title: "Formato non supportato", description: "Solo immagini JPEG/PNG." });
      return;
    }
    setUploading(true);
    try {
      for (const file of files) {
        const uploaded = await uploadFile(file);
        if (!uploaded?.objectPath) throw new Error("Upload fallito");
        await addPhoto.mutateAsync({
          id: jobId,
          data: { originalPath: uploaded.objectPath, originalName: file.name },
        });
      }
      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobId) });
      toast({ title: "Foto aggiunte", description: `${files.length} foto caricate. Lancia "Genera anteprime" per processarle.` });
    } catch (e) {
      toast({ variant: "destructive", title: "Errore", description: "Caricamento non completato." });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDownload = (url: string, filename: string) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = `stagify_${filename}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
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
          <h2 className="text-2xl font-serif mb-2">Progetto non trovato</h2>
          <p className="text-muted-foreground">Impossibile caricare i dettagli di questo progetto.</p>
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

  const hasApprovedPhotos = job.photos.some(p => p.approved === 1);
  const photoLimitReached = job.photos.length >= 10;

  return (
    <Layout>
      <div className="flex flex-col md:flex-row md:items-end justify-between mb-8 gap-4">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <h1 className="text-4xl font-serif text-foreground">{job.name}</h1>
            {isAnalyzing && <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100 border-none"><Loader2 className="w-3 h-3 mr-1 animate-spin" /> Analisi in corso</Badge>}
            {isFinalizing && <Badge className="bg-primary/20 text-primary hover:bg-primary/20 border-none"><Loader2 className="w-3 h-3 mr-1 animate-spin" /> Rendering finale...</Badge>}
            {isFinalsReady && <Badge className="bg-green-100 text-green-800 hover:bg-green-100 border-none">Completato</Badge>}
          </div>
          <p className="text-muted-foreground text-sm">
            {job.photoCount} foto • Caricato il {format(new Date(job.createdAt), "d MMMM yyyy", { locale: it })}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png"
            className="hidden"
            onChange={(e) => handleAddFiles(e.target.files)}
          />
          {canMutatePhotos && !isFinalsReady && (
            <Button
              variant="outline"
              size="lg"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading || photoLimitReached}
              className="shadow-sm"
              data-testid="btn-add-photos"
              title={photoLimitReached ? "Limite di 10 foto per progetto" : undefined}
            >
              {uploading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Plus className="w-4 h-4 mr-2" />}
              Aggiungi foto
            </Button>
          )}

          {(isUploaded || (isPreviewsReady && job.photos.some(p => p.status === "uploaded" || p.status === "error"))) && (
            <Button 
              size="lg" 
              onClick={handleGeneratePreviews}
              disabled={generatePreviews.isPending || job.photos.length === 0}
              className="shadow-sm"
              data-testid="btn-generate-previews"
            >
              <Wand2 className="w-4 h-4 mr-2" />
              {isPreviewsReady ? "Analizza nuove foto" : "Genera anteprime"}
            </Button>
          )}

          {isPreviewsReady && (
            <Button 
              size="lg" 
              onClick={handleGenerateFinals}
              disabled={generateFinals.isPending || !hasApprovedPhotos}
              className="shadow-sm"
              data-testid="btn-generate-finals"
            >
              <Check className="w-4 h-4 mr-2" />
              Genera versioni finali
            </Button>
          )}

          {isFinalsReady && (
            <Button 
              size="lg" 
              variant="outline"
              className="shadow-sm border-primary/20 text-primary hover:bg-primary/5"
              onClick={async () => {
                const finals = (job?.photos ?? []).filter(p => p.finalPath);
                for (const p of finals) {
                  handleDownload(getImageUrl(p.finalPath ?? null), p.originalName);
                  await new Promise(r => setTimeout(r, 400));
                }
              }}
              data-testid="btn-download-all"
            >
              <Download className="w-4 h-4 mr-2" />
              Scarica tutte
            </Button>
          )}
        </div>
      </div>

      {isAnalyzing && (
        <div className="bg-primary/5 border border-primary/10 rounded-xl p-8 text-center mb-12 animate-in fade-in slide-in-from-bottom-4">
          <div className="inline-flex w-16 h-16 bg-white rounded-full items-center justify-center shadow-sm mb-4">
            <Wand2 className="w-8 h-8 text-primary animate-pulse" />
          </div>
          <h3 className="text-xl font-serif mb-2">L'IA sta analizzando gli spazi</h3>
          <p className="text-muted-foreground max-w-lg mx-auto mb-5">
            Stiamo pulendo il disordine, correggendo la prospettiva e selezionando l'arredamento più adatto per valorizzare questi ambienti. Richiederà circa un minuto per foto.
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
            Annulla elaborazione
          </Button>
        </div>
      )}

      {isFinalizing && (
        <div className="bg-primary/5 border border-primary/10 rounded-xl p-8 text-center mb-12 animate-in fade-in slide-in-from-bottom-4">
          <div className="inline-flex w-16 h-16 bg-white rounded-full items-center justify-center shadow-sm mb-4">
            <Loader2 className="w-8 h-8 text-primary animate-spin" />
          </div>
          <h3 className="text-xl font-serif mb-2">Generazione rendering in alta qualità</h3>
          <p className="text-muted-foreground max-w-lg mx-auto mb-5">
            Stiamo applicando texture fotorealistiche, illuminazione naturale e ombre morbide. Questo processo crea immagini pronte per le riviste immobiliari.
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
            Annulla elaborazione
          </Button>
        </div>
      )}

      <div className="flex flex-col gap-10">
        {job.photos.map((photo, idx) => {
          const hasComparison = !!photo.previewPath;
          const afterPath = photo.finalPath ?? photo.previewPath;
          const downloadablePath = photo.finalPath ?? (photo.approved === 1 ? photo.previewPath : null);
          const isFinal = !!photo.finalPath;
          return (
            <div
              key={photo.id}
              className="flex flex-col bg-white rounded-2xl border shadow-sm overflow-hidden animate-in fade-in slide-in-from-bottom-8"
              style={{ animationDelay: `${idx * 100}ms`, animationFillMode: 'both' }}
              data-testid={`photo-card-${photo.id}`}
            >
              <div className="flex items-center justify-between px-5 py-3 border-b bg-muted/20">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="text-sm font-medium text-foreground truncate">{photo.originalName}</span>
                  {photo.approved === 1 && (
                    <span className="text-xs text-green-700 bg-green-100 px-2 py-0.5 rounded-full font-medium whitespace-nowrap">Approvata</span>
                  )}
                  {photo.status === 'analyzing' && (
                    <span className="text-xs text-blue-700 bg-blue-100 px-2 py-0.5 rounded-full font-medium whitespace-nowrap inline-flex items-center"><Loader2 className="w-3 h-3 mr-1 animate-spin"/>In analisi</span>
                  )}
                  {photo.status === 'error' && (
                    <span className="text-xs text-destructive bg-destructive/10 px-2 py-0.5 rounded-full font-medium whitespace-nowrap inline-flex items-center"><AlertCircle className="w-3 h-3 mr-1"/>Errore</span>
                  )}
                </div>
                {canMutatePhotos && photo.status !== "analyzing" && photo.status !== "finalizing" && (
                  <button
                    type="button"
                    onClick={() => handleDeletePhoto(photo.id)}
                    disabled={deletePhoto.isPending}
                    className="text-muted-foreground hover:text-destructive p-2 rounded-md transition-colors disabled:opacity-50"
                    title="Elimina foto"
                    data-testid={`btn-delete-photo-${photo.id}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>

              {hasComparison ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-px bg-border">
                  <div className="relative bg-muted aspect-[4/3]">
                    <button
                      type="button"
                      onClick={() => setZoomedPhoto({ beforeUrl: getImageUrl(photo.originalPath), afterUrl: getImageUrl(afterPath ?? null), name: photo.originalName, isFinal, view: "before" })}
                      className="absolute inset-0 w-full h-full group/zoom cursor-zoom-in"
                      title="Clicca per ingrandire"
                      data-testid={`btn-zoom-before-${photo.id}`}
                    >
                      <img
                        src={getImageUrl(photo.originalPath)}
                        alt="Prima"
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-black/0 group-hover/zoom:bg-black/20 transition-colors flex items-center justify-center">
                        <div className="bg-white/90 text-foreground rounded-full p-2.5 opacity-0 group-hover/zoom:opacity-100 transition-opacity shadow-lg">
                          <Maximize2 className="w-5 h-5" />
                        </div>
                      </div>
                    </button>
                    <div className="absolute top-3 left-3 bg-black/60 text-white text-xs px-2.5 py-1 rounded backdrop-blur-sm tracking-wide uppercase pointer-events-none">Prima</div>
                  </div>
                  <div className="relative bg-muted aspect-[4/3]">
                    <button
                      type="button"
                      onClick={() => setZoomedPhoto({ beforeUrl: getImageUrl(photo.originalPath), afterUrl: getImageUrl(afterPath ?? null), name: photo.originalName, isFinal, view: "after" })}
                      className="absolute inset-0 w-full h-full group/zoom cursor-zoom-in"
                      title="Clicca per ingrandire"
                      data-testid={`btn-zoom-after-${photo.id}`}
                    >
                      <img
                        src={getImageUrl(afterPath ?? null)}
                        alt="Dopo"
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-black/0 group-hover/zoom:bg-black/20 transition-colors flex items-center justify-center">
                        <div className="bg-white/90 text-foreground rounded-full p-2.5 opacity-0 group-hover/zoom:opacity-100 transition-opacity shadow-lg">
                          <Maximize2 className="w-5 h-5" />
                        </div>
                      </div>
                    </button>
                    <div className="absolute top-3 left-3 bg-primary text-white text-xs px-2.5 py-1 rounded backdrop-blur-sm tracking-wide uppercase pointer-events-none">Dopo</div>
                    {isFinal && (
                      <div className="absolute bottom-2 right-3 text-[10px] text-white/80 drop-shadow-md tracking-wider uppercase pointer-events-none">
                        Foto virtualmente arredata
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="relative bg-muted aspect-[16/9]">
                  <img
                    src={getImageUrl(photo.originalPath)}
                    alt="Originale"
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                  {photo.status === 'analyzing' && (
                    <div className="absolute inset-0 bg-background/60 backdrop-blur-sm flex flex-col items-center justify-center">
                      <Loader2 className="w-10 h-10 text-primary animate-spin mb-2" />
                      <span className="text-sm font-medium">L'IA sta arredando questa stanza...</span>
                    </div>
                  )}
                  {photo.status === 'error' && (
                    <div className="absolute inset-0 bg-destructive/10 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center">
                      <AlertCircle className="w-10 h-10 text-destructive mb-2" />
                      <span className="text-sm font-medium text-destructive mb-1">Elaborazione fallita</span>
                      <span className="text-xs text-destructive/80 max-w-md">{photo.errorMessage}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-t bg-muted/10">
                <div className="flex flex-wrap gap-2">
                  {hasComparison && photo.status !== 'finalizing' && canMutatePhotos && (
                    <>
                      <Button
                        variant={photo.approved === 1 ? "default" : "outline"}
                        size="sm"
                        onClick={() => handleApprove(photo.id, photo.approved !== 1)}
                        className={cn(
                          "transition-all",
                          photo.approved === 1 ? "bg-green-600 hover:bg-green-700 shadow-sm" : ""
                        )}
                        data-testid={`btn-approve-${photo.id}`}
                      >
                        <Check className="w-4 h-4 mr-2" />
                        {photo.approved === 1 ? "Approvata" : "Approva"}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleRegenerate(photo.id)}
                        disabled={regeneratePreview.isPending}
                        data-testid={`btn-regenerate-${photo.id}`}
                      >
                        <RefreshCw className={cn("w-4 h-4 mr-2", regeneratePreview.isPending && "animate-spin")} />
                        Rigenera
                      </Button>
                    </>
                  )}
                  {photo.status === "error" && canMutatePhotos && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleRegenerate(photo.id)}
                      disabled={regeneratePreview.isPending}
                      data-testid={`btn-retry-${photo.id}`}
                    >
                      <RefreshCw className={cn("w-4 h-4 mr-2", regeneratePreview.isPending && "animate-spin")} />
                      Riprova analisi
                    </Button>
                  )}
                </div>

                {downloadablePath && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleDownload(getImageUrl(downloadablePath), photo.originalName)}
                    className="border-primary/30 text-primary hover:bg-primary/5"
                    data-testid={`btn-download-${photo.id}`}
                  >
                    <Download className="w-4 h-4 mr-2" />
                    {isFinal ? "Salva alta risoluzione" : "Salva nella gallery"}
                  </Button>
                )}
              </div>
            </div>
          );
        })}

        {canMutatePhotos && !isFinalsReady && !photoLimitReached && (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="rounded-2xl border-2 border-dashed border-muted-foreground/30 hover:border-primary/50 hover:bg-primary/5 transition-colors flex flex-col items-center justify-center py-16 text-muted-foreground hover:text-primary disabled:opacity-50"
            data-testid="btn-add-photos-tile"
          >
            {uploading ? (
              <Loader2 className="w-10 h-10 animate-spin mb-3" />
            ) : (
              <UploadCloud className="w-10 h-10 mb-3" />
            )}
            <span className="font-medium">{uploading ? "Caricamento..." : "Aggiungi altre foto"}</span>
            <span className="text-xs mt-1">{job.photos.length}/10</span>
          </button>
        )}
      </div>

      <Dialog open={!!zoomedPhoto} onOpenChange={(open) => !open && setZoomedPhoto(null)}>
        <DialogContent
          className="max-w-[95vw] max-h-[95vh] w-auto p-0 bg-black/95 border-none overflow-hidden"
          onKeyDown={(e) => {
            if (!zoomedPhoto) return;
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              if (zoomedPhoto.afterUrl) setZoomedPhoto({ ...zoomedPhoto, view: zoomedPhoto.view === "before" ? "after" : "before" });
            }
          }}
        >
          <DialogTitle className="sr-only">{zoomedPhoto?.name ?? "Anteprima"}</DialogTitle>
          {zoomedPhoto && (() => {
            const isAfter = zoomedPhoto.view === "after";
            const currentUrl = isAfter ? (zoomedPhoto.afterUrl ?? zoomedPhoto.beforeUrl) : zoomedPhoto.beforeUrl;
            const canSwitch = !!zoomedPhoto.afterUrl;
            const toggleView = () => canSwitch && setZoomedPhoto({ ...zoomedPhoto, view: isAfter ? "before" : "after" });
            return (
              <div className="relative flex items-center justify-center">
                <img
                  src={currentUrl}
                  alt={zoomedPhoto.name}
                  className="max-w-[95vw] max-h-[95vh] w-auto h-auto object-contain"
                />
                <div className="absolute top-3 left-4 flex items-center gap-2">
                  <span className={cn("text-xs px-3 py-1.5 rounded backdrop-blur-sm tracking-wide uppercase text-white", isAfter ? "bg-primary" : "bg-black/60")}>
                    {isAfter ? "Dopo" : "Prima"}
                  </span>
                  <span className="bg-black/60 text-white text-xs px-3 py-1.5 rounded backdrop-blur-sm tracking-wide">
                    {zoomedPhoto.name}
                  </span>
                </div>
                {isAfter && zoomedPhoto.isFinal && (
                  <div className="absolute bottom-3 right-4 text-[11px] text-white/85 drop-shadow-md tracking-wider uppercase">
                    Foto virtualmente arredata
                  </div>
                )}
                {canSwitch && (
                  <>
                    <button
                      type="button"
                      onClick={toggleView}
                      className="absolute left-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/60 text-white hover:bg-black/80 flex items-center justify-center transition-colors"
                      title="Precedente"
                      data-testid="btn-zoom-prev"
                    >
                      <ChevronLeft className="w-6 h-6" />
                    </button>
                    <button
                      type="button"
                      onClick={toggleView}
                      className="absolute right-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/60 text-white hover:bg-black/80 flex items-center justify-center transition-colors"
                      title="Successivo"
                      data-testid="btn-zoom-next"
                    >
                      <ChevronRight className="w-6 h-6" />
                    </button>
                    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex gap-1.5">
                      <span className={cn("w-2 h-2 rounded-full transition-colors", !isAfter ? "bg-white" : "bg-white/40")} />
                      <span className={cn("w-2 h-2 rounded-full transition-colors", isAfter ? "bg-white" : "bg-white/40")} />
                    </div>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setZoomedPhoto(null)}
                  className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/60 text-white hover:bg-black/80 flex items-center justify-center transition-colors"
                  title="Chiudi"
                  data-testid="btn-zoom-close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>
    </Layout>
  );
}
