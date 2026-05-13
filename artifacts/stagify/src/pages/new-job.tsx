import { useState, useCallback, useRef } from "react";
import { Layout } from "@/components/layout";
import { useLocation } from "wouter";
import { useCreateJob, useAddJobPhoto, getGetJobQueryKey } from "@workspace/api-client-react";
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
}

export function NewJob() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const createJob = useCreateJob();
  const addPhoto = useAddJobPhoto();
  
  const [jobName, setJobName] = useState("");
  const [files, setFiles] = useState<UploadingFile[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { uploadFile } = useUpload();

  const startUpload = async (id: string, file: File) => {
    try {
      const response = await uploadFile(file);
      if (response?.objectPath) {
        setFiles(prev => prev.map(f =>
          f.id === id
            ? { ...f, status: 'success', progress: 100, objectPath: response.objectPath }
            : f,
        ));
      } else {
        throw new Error("Upload returned no objectPath");
      }
    } catch (err) {
      setFiles(prev => prev.map(f =>
        f.id === id ? { ...f, status: 'error', progress: 0 } : f,
      ));
      toast({
        variant: "destructive",
        title: "Upload error",
        description: `Could not upload ${file.name}. Please try again.`,
      });
    }
  };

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
  const MAX_EDGE = 2560; // px — Stagify target is 2048–4000, anything above is wasted bandwidth
  const DOWNSCALE_THRESHOLD = 1.5 * 1024 * 1024; // skip downscale if already < 1.5 MB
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

  async function downscaleIfNeeded(file: File): Promise<File> {
    // Small files or non-raster: skip
    if (file.size <= DOWNSCALE_THRESHOLD) return file;
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) return file;
    try {
      const bitmap = await createImageBitmap(file);
      const longEdge = Math.max(bitmap.width, bitmap.height);
      if (longEdge <= MAX_EDGE) {
        bitmap.close?.();
        return file;
      }
      const scale = MAX_EDGE / longEdge;
      const w = Math.round(bitmap.width * scale);
      const h = Math.round(bitmap.height * scale);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        bitmap.close?.();
        return file;
      }
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close?.();
      const blob: Blob | null = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.9),
      );
      if (!blob || blob.size >= file.size) return file;
      const newName = file.name.replace(/\.(png|webp|jpeg|jpg)$/i, ".jpg");
      return new File([blob], newName, { type: "image/jpeg" });
    } catch {
      return file;
    }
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

    // Convert HEIC + downscale in parallel — was sequential, the slowest
    // bottleneck for users dropping 10 iPhone photos at once.
    const prepared = (
      await Promise.all(
        accepted.map(async (f) => {
          try {
            const converted = await convertHeicIfNeeded(f);
            return await downscaleIfNeeded(converted);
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
    setFiles(prev => prev.filter(f => f.id !== id));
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

    const successfulFiles = files.filter(f => f.status === 'success' && f.objectPath);
    
    if (successfulFiles.length !== files.length) {
      toast({
        title: "Upload in progress",
        description: "Wait for all uploads to finish before continuing.",
        variant: "destructive",
      });
      return;
    }

    try {
      setIsSubmitting(true);
      
      // 1. Create the job
      const job = await createJob.mutateAsync({ data: { name: jobName } });
      
      // 2. Add all uploaded photos to the job
      await Promise.all(successfulFiles.map(f => 
        addPhoto.mutateAsync({ 
          id: job.id, 
          data: { 
            originalPath: f.objectPath!, 
            originalName: f.file.name 
          } 
        })
      ));

      // Pre-fetch/invalidate to ensure smooth transition
      queryClient.invalidateQueries({ queryKey: getGetJobQueryKey(job.id) });
      
      toast({
        title: "Project created",
        description: "Your photos have been uploaded successfully.",
      });
      
      setLocation(`/app/jobs/${job.id}`);
    } catch (error) {
      console.error(error);
      toast({
        title: "Error",
        description: "Something went wrong while creating the project.",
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
              onChange={(e) => setJobName(e.target.value)}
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
              className={cn(
                "border-2 border-dashed rounded-xl p-12 text-center cursor-pointer transition-colors duration-200 ease-in-out bg-white",
                "hover:border-primary/50 hover:bg-primary/5",
                "flex flex-col items-center justify-center min-h-[240px]"
              )}
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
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
                        <span className="text-sm text-destructive font-medium">Error</span>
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
                  Creating...
                </>
              ) : (
                <>
                  Continue to staging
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
