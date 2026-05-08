import { Layout } from "@/components/layout";
import { useListJobs, useDeleteJob, getListJobsQueryKey } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { format } from "date-fns";
import { it } from "date-fns/locale";
import { Plus, ImageIcon, Clock, CheckCircle2, AlertCircle, Trash2 } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";

export function Home() {
  const { data: jobs, isLoading, isError } = useListJobs();
  const deleteJob = useDeleteJob();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const handleDelete = async (e: React.MouseEvent, id: number, name: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (!confirm(`Vuoi davvero eliminare il progetto "${name}"? Questa azione non può essere annullata.`)) return;
    try {
      await deleteJob.mutateAsync({ id });
      queryClient.invalidateQueries({ queryKey: getListJobsQueryKey() });
      toast({ title: "Progetto eliminato" });
    } catch {
      toast({ variant: "destructive", title: "Errore", description: "Impossibile eliminare il progetto." });
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "draft":
        return <Badge variant="secondary" className="font-normal">Bozza</Badge>;
      case "analyzing":
      case "finalizing":
        return <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-200 font-normal"><Clock className="w-3 h-3 mr-1" /> In elaborazione</Badge>;
      case "previews_ready":
        return <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200 font-normal"><ImageIcon className="w-3 h-3 mr-1" /> Anteprime pronte</Badge>;
      case "finals_ready":
        return <Badge variant="outline" className="bg-green-50 text-green-700 border-green-200 font-normal"><CheckCircle2 className="w-3 h-3 mr-1" /> Completato</Badge>;
      case "error":
        return <Badge variant="destructive" className="font-normal"><AlertCircle className="w-3 h-3 mr-1" /> Errore</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  return (
    <Layout>
      <div className="flex items-end justify-between mb-12">
        <div>
          <h1 className="text-4xl mb-2 text-foreground">I tuoi progetti</h1>
          <p className="text-muted-foreground font-sans">Gestisci le foto dei tuoi immobili e crea nuove versioni arredate.</p>
        </div>
        <Link href="/app/jobs/new" className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/90 h-11 px-8 py-2" data-testid="button-create-new">
          <Plus className="w-4 h-4" />
          Nuovo Progetto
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
          <h3 className="text-lg font-medium text-foreground mb-1">Si è verificato un errore</h3>
          <p className="text-muted-foreground">Impossibile caricare i progetti. Riprova più tardi.</p>
        </div>
      ) : !jobs || jobs.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center py-20 bg-muted/30 rounded-2xl border border-dashed">
          <div className="w-20 h-20 bg-primary/10 rounded-full flex items-center justify-center mb-6">
            <ImageIcon className="w-10 h-10 text-primary opacity-80" />
          </div>
          <h2 className="text-2xl font-serif mb-2 text-foreground">Nessun progetto</h2>
          <p className="text-muted-foreground mb-8 max-w-md text-center">Inizia caricando le foto di una stanza vuota o disordinata. L'intelligenza artificiale la trasformerà in uno spazio da rivista.</p>
          <Link href="/app/jobs/new" className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground hover:bg-primary/90 h-11 px-8 py-2" data-testid="button-create-first">
            Inizia il tuo primo progetto
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {jobs.map((job) => (
            <div key={job.id} className="relative group">
              <Link href={`/app/jobs/${job.id}`} className="block rounded-xl border bg-card p-6 shadow-sm hover:shadow-md transition-all duration-300 hover:border-primary/20 flex flex-col" data-testid={`card-job-${job.id}`}>
                <div className="flex justify-between items-start mb-4 gap-3">
                  <h3 className="font-serif text-xl font-medium group-hover:text-primary transition-colors line-clamp-1 pr-10" title={job.name}>{job.name}</h3>
                  {getStatusBadge(job.status)}
                </div>
                <div className="mt-auto pt-6 flex items-center text-sm text-muted-foreground">
                  <div className="flex items-center gap-1.5 mr-6">
                    <ImageIcon className="w-4 h-4 opacity-70" />
                    <span>{job.photoCount} {job.photoCount === 1 ? 'foto' : 'foto'}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Clock className="w-4 h-4 opacity-70" />
                    <span>{format(new Date(job.createdAt), "d MMM yyyy", { locale: it })}</span>
                  </div>
                </div>
              </Link>
              <button
                type="button"
                onClick={(e) => handleDelete(e, job.id, job.name)}
                disabled={deleteJob.isPending}
                className="absolute bottom-5 right-5 w-9 h-9 rounded-full bg-white border border-transparent text-muted-foreground hover:text-destructive hover:border-destructive/30 hover:bg-destructive/5 flex items-center justify-center transition-colors opacity-0 group-hover:opacity-100 focus:opacity-100 disabled:opacity-50"
                title="Elimina progetto"
                data-testid={`btn-delete-job-${job.id}`}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </Layout>
  );
}
