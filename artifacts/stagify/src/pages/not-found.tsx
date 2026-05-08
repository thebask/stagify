import { Layout } from "@/components/layout";
import { Link } from "wouter";
import { FileQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <Layout>
      <div className="flex-1 flex flex-col items-center justify-center py-20">
        <div className="w-24 h-24 bg-muted rounded-full flex items-center justify-center mb-8">
          <FileQuestion className="w-12 h-12 text-muted-foreground opacity-50" />
        </div>
        <h1 className="text-5xl font-serif mb-4 text-foreground">Page not found</h1>
        <p className="text-muted-foreground mb-10 max-w-md text-center text-lg">
          The page you're looking for doesn't exist or has been removed.
        </p>
        <Link href="/app">
          <Button size="lg" className="px-8 shadow-sm">
            Back to your projects
          </Button>
        </Link>
      </div>
    </Layout>
  );
}
