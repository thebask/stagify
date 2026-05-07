import { Link } from "wouter";

interface LayoutProps {
  children: React.ReactNode;
}

export function Layout({ children }: LayoutProps) {
  return (
    <div className="min-h-[100dvh] flex flex-col w-full bg-background selection:bg-primary selection:text-primary-foreground">
      <header className="sticky top-0 z-50 w-full border-b bg-background/80 backdrop-blur-sm">
        <div className="container mx-auto px-6 h-16 flex items-center justify-between">
          <Link href="/" className="font-serif text-2xl tracking-tight text-primary transition-opacity hover:opacity-80" data-testid="link-home">
            Stagify
          </Link>
          <nav className="flex items-center space-x-6">
            <Link href="/" className="text-sm font-medium text-muted-foreground hover:text-foreground transition-colors" data-testid="link-dashboard">
              I tuoi progetti
            </Link>
            <Link href="/jobs/new" className="text-sm font-medium bg-primary text-primary-foreground px-4 py-2 rounded-md hover:bg-primary/90 transition-colors" data-testid="link-new-job">
              Nuovo progetto
            </Link>
          </nav>
        </div>
      </header>
      <main className="flex-1 container mx-auto px-6 py-12 flex flex-col">
        {children}
      </main>
      <footer className="py-8 border-t bg-muted/30">
        <div className="container mx-auto px-6 text-center text-sm text-muted-foreground">
          &copy; {new Date().getFullYear()} Stagify. Tutti i diritti riservati.
        </div>
      </footer>
    </div>
  );
}
