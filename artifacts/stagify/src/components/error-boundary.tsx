import React from "react";
import { AlertTriangle, RotateCw } from "lucide-react";

interface Props {
  children: React.ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    if (typeof window !== "undefined") {
      // Surface to console so we still see it in Replit logs / browser devtools.
      // We intentionally don't ship Sentry yet — see replit.md "Operations & monitoring".
      console.error("[ErrorBoundary]", error, info.componentStack);
    }
  }

  reset = () => this.setState({ error: null });

  reload = () => {
    if (typeof window !== "undefined") window.location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-background px-6">
        <div className="max-w-md w-full text-center">
          <div className="w-16 h-16 mx-auto mb-6 rounded-full bg-destructive/10 flex items-center justify-center">
            <AlertTriangle className="w-7 h-7 text-destructive" />
          </div>
          <h1 className="font-serif text-3xl mb-3">Something went wrong</h1>
          <p className="text-muted-foreground mb-2">
            An unexpected error occurred while loading this page.
          </p>
          <p className="text-xs text-muted-foreground mb-8 font-mono break-words">
            {this.state.error.message || "Unknown error"}
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <button
              type="button"
              onClick={this.reload}
              className="inline-flex items-center justify-center gap-2 h-11 px-6 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 text-sm font-medium"
            >
              <RotateCw className="w-4 h-4" /> Reload page
            </button>
            <a
              href="/stagify/app"
              onClick={this.reset}
              className="inline-flex items-center justify-center gap-2 h-11 px-6 rounded-md border bg-background hover:bg-accent text-sm font-medium"
            >
              Back to projects
            </a>
          </div>
        </div>
      </div>
    );
  }
}
