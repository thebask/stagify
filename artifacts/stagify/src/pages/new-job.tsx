import { useState, useCallback, useRef } from "react";
import { Layout } from "@/components/layout";
import { useLocation } from "wouter";
import {
  useCreateJob,
  useAddJobPhoto,
  useUpdateJob,
  useDeletePhoto,
  useDeleteJob,
  getGetJobQueryKey,
  getListJobsQueryKey,
} from "@workspace/api-client-react";
import { useUpload } from "@workspace/object-storage-web";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { UploadCloud, X, Loader2, ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";

interface UploadingFile {
  id: string;
  file: File;
  progress: number;
  status: 'pending' | 'uploading' | 'success' | 'error';
  objectPath?: string;
  photoId?: number;
  errorMessage?: string;
}

export function NewJob() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const createJob = useCreateJob();
  const addPhoto = useAddJobPhoto();
  const updateJob = useUpdateJob();
  const deletePhoto = useDeletePhoto();
  const deleteJob = useDeleteJob();
  
  const [jobName, setJobName] = useState("");
  const [files, setFiles] = useState<UploadingFile[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [jobId, setJobId] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Refs used to dedupe parallel "ensure job" calls when several uploads
  // race after the first file is added.
  const jobIdRef = useRef<number | null>(null);
  const jobNameRef = useRef<string>("");
  const ensureJobPromiseRef = useRef<Promise<number> | null>(null);
  // Used to debounce name persistence so we don't fire one PATCH per keystroke.
  const renameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Tracks files the user removed while their upload was still in flight,
  // so we can delete the photo from the server once it eventually finishes.
  const removedIdsRef = useRef<Set<string>>(new Set());

  const { uploadFile } = useUpload();

  /**
   * Lazily create the job on the server the first time a photo upload
   * succeeds. Subsequent uploads reuse the same jobId. This is the core
   * of the auto-save behavior: once the job exists in the DB, the user
   * can leave the page and find it again from "Home".
   */
  const ensureJob = useCallback(async (): Promise<number> => {
    if (jobIdRef.current) return jobIdRef.current;
    if (ensureJobPromiseRef.current) return ensureJobPromiseRef.current;
    const name = jobNameRef.current.trim() || "Untitled project";
    const promise = createJob
      .mutateAsync({ data: { name } })
      .then((job) => {
        jobIdRef.current = job.id;
        setJobId(job.id);
        queryClient.invalidateQueries({ queryKey: getListJobsQueryKey() });
        return job.id;
      })
      .finally(() => {
        ensureJobPromiseRef.current = null;
      });
    ensureJobPromiseRef.current = promise;
    return promise;
  }, [createJob, queryClient]);

  const startUpload = async (id: string, file: File) => {
    try {
      const response = await uploadFile(file);
      // Attach the uploaded object to a real DB job right away so the
      // work isn't lost if the user leaves the page.
      const currentJobId = await ensureJob();
      const photo = await addPhoto.mutateAsync({
        id: currentJobId,
        data: { originalPath: response.objectPath, originalName: file.name },
      });
      // If the user removed this row while the upload was in flight, the
      // photo now exists on the server but no longer appears in the UI —
      // delete it immediately to keep client and server in sync.
      if (removedIdsRef.current.has(id)) {
        removedIdsRef.current.delete(id);
        deletePhoto
          .mutateAsync({ id: photo.id })
          .then(() => {
            queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(currentJobId) });
            queryClient.invalidateQueries({ queryKey: getListJobsQueryKey() });
          })
          .catch(() => {
            // Non-fatal: the ghost photo will be cleaned up by recoverStuckJobs
            // or via the job-details page if the user opens it.
          });
        return;
      }
      setFiles((prev) =>
        prev.map((f) =>
          f.id === id
            ? {
                ...f,
                status: "success",
                progress: 100,
                objectPath: response.objectPath,
                photoId: photo.id,
                errorMessage: undefined,
              }
            : f,
        ),
      );
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? friendlyUploadError(err.message)
          : "Unknown upload error";
      setFiles((prev) =>
        prev.map((f) =>
          f.id === id ? { ...f, status: "error", progress: 0, errorMessage: message } : f,
        ),
      );
      toast({
        variant: "destructive",
        title: `Could not upload ${file.name}`,
        description: message,
      });
    }
  };

  /**
   * Map raw server error strings to clearer end-user messages.
   * Keeps the original wording when it's already useful.
   */
  function friendlyUploadError(raw: string): string {
    const lower = raw.toLowerCase();
    if (lower.includes("too large") || lower.includes("25 mb")) {
      return "File is over the 25 MB limit. Compress it or use a smaller photo.";
    }
    if (lower.includes("unsupported") || lower.includes("not a supported") || lower.includes("not appear to be a valid image")) {
      return "This file isn't a recognized image (JPG, PNG, WEBP, HEIC).";
    }
    if (lower.includes("network") || lower.includes("failed to fetch")) {
      return "Network problem. Check your connection and try again.";
    }
    if (lower.includes("unauthorized")) {
      return "Your session expired. Please sign in again.";
    }
    return raw;
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void addFiles(Array.from(e.target.files));
    }
  };

  const handleDrop = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void addFiles(Array.from(e.dataTransfer.files));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 MB
  const ACCEPTED_EXT = /\.(jpe?g|png|webp|heic|heif)$/i;
  const HEIC_RE = /\.(heic|heif)$/i;
  const UPLOAD_CONCURRENCY = 4;

  async function convertHeicIfNeeded(file: File): Promise<File> {
    if (!HEIC_RE.test(file.name) && !["image/heic", "image/heif"].includes(file.type)) {
      return file;
    }
    const heic2any = (await import("heic2any")).default;
    const blob = (await heic2any({ blob: file, toType: "image/jpeg", quality: 0.92 })) as Blob;
    const newName = file.name.replace(HEIC_RE, ".jpg");
    return new File([blob], newName, { type: "image/jpeg" });
  }

  const addFiles = async (newFiles: File[]) => {
    const tooBig: string[] = [];
    const wrongType: string[] = [];
    const accepted: File[] = [];
    for (const f of newFiles) {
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
        description: `Skipped ${tooBig.length} file(s) over 25 MB. Please compress and try again.`,
      });
    }
    if (accepted.length === 0) return;

    const hasHeic = accepted.some(
      (f) => HEIC_RE.test(f.name) || ["image/heic", "image/heif"].includes(f.type),
    );
    if (hasHeic) {
      toast({
        title: "Converting iPhone photos…",
        description: "HEIC files are being converted to JPEG.",
      });
    }

    // Convert HEIC in parallel — was sequential, the slowest bottleneck for
    // users dropping 10 iPhone photos at once. Originals are uploaded at full
    // resolution: the AI pipeline must receive the highest-quality source
    // available, no client-side downscaling.
    const prepared = (
      await Promise.all(
        accepted.map(async (f) => {
          try {
            return await convertHeicIfNeeded(f);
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

    const newUploads = prepared.map((file) => ({
      id: Math.random().toString(36).substring(7),
      file,
      progress: 0,
      status: "pending" as const,
    }));

    setFiles((prev) => [...prev, ...newUploads]);

    // Limit concurrency: too many parallel uploads saturate the connection
    // and actually go *slower* end-to-end than a small concurrency window.
    let cursor = 0;
    const runWorker = async () => {
      while (cursor < newUploads.length) {
        const upload = newUploads[cursor++];
        if (!upload) break;
        setFiles((prev) =>
          prev.map((f) => (f.id === upload.id ? { ...f, status: "uploading" } : f)),
        );
        await startUpload(upload.id, upload.file);
      }
    };
    void Promise.all(
      Array.from({ length: Math.min(UPLOAD_CONCURRENCY, newUploads.length) }, () =>
        runWorker(),
      ),
    );
  };

  const removeFile = (id: string) => {
    const target = files.find((f) => f.id === id);
    setFiles((prev) => prev.filter((f) => f.id !== id));
    // If the upload is still in flight, mark the id so that when it
    // eventually completes we delete the resulting photo on the server.
    if (target && target.status === "uploading" && !target.photoId) {
      removedIdsRef.current.add(id);
    }
    // If the photo was already attached to the saved job, also remove it
    // server-side. Best-effort: a failed delete still removes from the UI
    // but surfaces a toast so the user knows.
    if (target?.photoId) {
      deletePhoto
        .mutateAsync({ id: target.photoId })
        .then(() => {
          if (jobIdRef.current) {
            queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(jobIdRef.current) });
          }
          queryClient.invalidateQueries({ queryKey: getListJobsQueryKey() });
        })
        .catch((err) => {
          toast({
            variant: "destructive",
            title: "Could not delete photo from project",
            description:
              err instanceof Error && err.message ? err.message : "Please try again.",
          });
        });
    }
  };

  /**
   * Persist the property name change to the server (debounced) once the
   * project has already been created on the first upload.
   */
  const handleNameChange = (value: string) => {
    setJobName(value);
    jobNameRef.current = value;
    if (!jobIdRef.current) return;
    const id = jobIdRef.current;
    const trimmed = value.trim();
    if (!trimmed) return;
    if (renameTimerRef.current) clearTimeout(renameTimerRef.current);
    renameTimerRef.current = setTimeout(() => {
      updateJob
        .mutateAsync({ id, data: { name: trimmed } })
        .then(() => {
          queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(id) });
          queryClient.invalidateQueries({ queryKey: getListJobsQueryKey() });
        })
        .catch(() => {
          // Silent: user can retry by editing again. We don't want to spam
          // toasts on every keystroke if the network is flaky.
        });
    }, 600);
  };

  const handleSubmit = async () => {
    if (!jobName.trim()) {
      toast({
        title: "Name required",
        description: "Please enter a name for the project.",
        variant: "destructive",
      });
      return;
    }

    if (files.length === 0) {
      toast({
        title: "No photos",
        description: "Upload at least one photo to continue.",
        variant: "destructive",
      });
      return;
    }

    if (files.some((f) => f.status === "uploading")) {
      toast({
        title: "Upload in progress",
        description: "Wait for all uploads to finish before continuing.",
        variant: "destructive",
      });
      return;
    }

    const successfulFiles = files.filter((f) => f.status === "success" && f.photoId);

    if (successfulFiles.length === 0) {
      // No photo ever made it to the server. If a draft job was created
      // along the way (e.g. an upload reached `addPhoto` then was deleted),
      // remove it so we don't accumulate empty projects on Home.
      if (jobIdRef.current) {
        const draftId = jobIdRef.current;
        jobIdRef.current = null;
        setJobId(null);
        deleteJob
          .mutateAsync({ id: draftId })
          .then(() => {
            queryClient.invalidateQueries({ queryKey: getListJobsQueryKey() });
          })
          .catch(() => {
            // Non-fatal — user can delete it manually from Home if needed.
          });
      }
      toast({
        title: "No photos saved",
        description: "All uploads failed. Please try again.",
        variant: "destructive",
      });
      return;
    }

    try {
      setIsSubmitting(true);

      // The job was already created lazily during the first upload and
      // photos were attached as they completed, so all that's left is
      // making sure the latest name is saved before navigating.
      const currentJobId = jobIdRef.current;
      if (!currentJobId) {
        // Fallback: shouldn't normally happen because uploads create the
        // job. If it does (e.g. user only had failed uploads), create now.
        const created = await createJob.mutateAsync({ data: { name: jobName } });
        setLocation(`/app/jobs/${created.id}`);
        return;
      }

      if (renameTimerRef.current) clearTimeout(renameTimerRef.current);
      const trimmed = jobName.trim();
      if (trimmed && trimmed !== "Untitled project") {
        await updateJob
          .mutateAsync({ id: currentJobId, data: { name: trimmed } })
          .catch(() => {
            // Non-fatal: the project is saved, just with a stale name.
          });
      }

      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(currentJobId) });
      queryClient.invalidateQueries({ queryKey: getListJobsQueryKey() });

      setLocation(`/app/jobs/${currentJobId}`);
    } catch (error) {
      console.error(error);
      toast({
        title: "Error",
        description:
          error instanceof Error && error.message
            ? error.message
            : "Something went wrong while creating the project.",
        variant: "destructive",
      });
      setIsSubmitting(false);
    }
  };

  return (
    <Layout>
      <div className="max-w-3xl mx-auto w-full">
        <h1 className="text-4xl mb-8 text-foreground font-serif">New project</h1>
        
        <div className="space-y-10">
          <div className="space-y-4">
            <Label htmlFor="jobName" className="text-lg font-serif font-normal">Property name or address</Label>
            <Input 
              id="jobName" 
              placeholder="e.g. 1242 Maple Ave, Austin TX" 
              value={jobName}
              onChange={(e) => handleNameChange(e.target.value)}
              className="h-14 text-lg px-4 bg-white border-muted-foreground/20 focus-visible:ring-primary/20"
              data-testid="input-job-name"
            />
          </div>

          <div className="space-y-4">
            <Label className="text-lg font-serif font-normal">Room photos</Label>
            <p className="text-muted-foreground text-sm">Upload photos of empty or cluttered rooms. You'll get the best results with well-lit rooms and landscape framing.</p>

            <div className="rounded-lg border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-foreground/80">
              <div className="font-medium text-foreground mb-1.5 flex items-center gap-2">
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-primary" />
                For best MLS-ready results
              </div>
              <ul className="space-y-1 text-xs leading-relaxed list-disc pl-5 marker:text-primary">
                <li><strong>Landscape</strong> orientation, 3:2 or 4:3 aspect ratio</li>
                <li><strong>High resolution</strong> — at least 2048&nbsp;px wide (2500–4000&nbsp;px on the long side is ideal)</li>
                <li>Wide-angle (16–24&nbsp;mm equivalent), with <strong>clean verticals</strong> — hold the phone level, don't tilt up or down</li>
                <li>Bright, even daylight; avoid heavy shadows and direct flash</li>
                <li>No people or pets in the frame (Miami MLS compliance)</li>
              </ul>
            </div>

            <div 
              role="button"
              tabIndex={0}
              aria-label="Upload room photos. Drag files here or press Enter to choose from your device."
              className={cn(
                "border-2 border-dashed rounded-xl p-12 text-center cursor-pointer transition-colors duration-200 ease-in-out bg-white",
                "hover:border-primary/50 hover:bg-primary/5",
                "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2",
                "flex flex-col items-center justify-center min-h-[240px]"
              )}
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              data-testid="dropzone-upload"
            >
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
                className="hidden"
                ref={fileInputRef}
                onChange={handleFileChange}
              />
              <div className="w-16 h-16 bg-muted rounded-full flex items-center justify-center mb-6">
                <UploadCloud className="w-8 h-8 text-primary/70" />
              </div>
              <p className="text-lg font-medium text-foreground mb-2">Drag your photos here</p>
              <p className="text-muted-foreground text-sm">or click to browse from your device</p>
              <p className="text-xs text-muted-foreground mt-3">JPG · PNG · WEBP · HEIC · max 25 MB per file</p>
            </div>
            
            {files.length > 0 && (
              <div className="mt-8 space-y-3">
                {files.map((file) => (
                  <div key={file.id} className="flex items-center gap-4 p-4 bg-white border rounded-lg shadow-sm">
                    <div className="w-12 h-12 bg-muted rounded overflow-hidden relative flex-shrink-0">
                      <img 
                        src={URL.createObjectURL(file.file)} 
                        alt="preview" 
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-foreground truncate">{file.file.name}</p>
                      <p className="text-xs text-muted-foreground">{(file.file.size / 1024 / 1024).toFixed(2)} MB</p>
                      {file.status === 'error' && file.errorMessage && (
                        <p
                          className="text-xs text-destructive mt-1 leading-snug"
                          data-testid={`text-upload-error-${file.id}`}
                        >
                          {file.errorMessage}
                        </p>
                      )}
                    </div>
                    
                    <div className="flex items-center gap-4">
                      {file.status === 'uploading' && (
                        <div className="flex items-center text-sm text-primary">
                          <Loader2 className="w-4 h-4 animate-spin mr-2" />
                          Uploading...
                        </div>
                      )}
                      {file.status === 'success' && (
                        <span className="text-sm text-green-600 font-medium">Uploaded</span>
                      )}
                      {file.status === 'error' && (
                        <span className="text-sm text-destructive font-medium whitespace-nowrap">Error</span>
                      )}
                      
                      <Button 
                        variant="ghost" 
                        size="icon" 
                        onClick={() => removeFile(file.id)}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <X className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-8 border-t flex justify-end">
            <Button 
              size="lg" 
              className="h-14 px-8 text-lg w-full md:w-auto shadow-md hover:shadow-lg transition-all"
              onClick={handleSubmit}
              disabled={isSubmitting || files.length === 0 || !jobName.trim() || files.some(f => f.status === 'uploading')}
              data-testid="button-submit-job"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                  Opening...
                </>
              ) : (
                <>
                  {jobId ? "Open project" : "Continue to staging"}
                  <ArrowRight className="w-5 h-5 ml-2" />
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
    </Layout>
  );
}
