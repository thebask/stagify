import { useEffect, useRef, lazy, Suspense } from "react";
import { Switch, Route, Redirect, Router as WouterRouter, useLocation } from "wouter";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { ClerkProvider, SignIn, SignUp, Show, useClerk, useAuth } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { setAuthTokenGetter } from "@workspace/api-client-react";
import { shadcn } from "@clerk/themes";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import { Home } from "@/pages/home";
import { Landing } from "@/pages/landing";
import { CookieBanner } from "@/components/cookie-banner";
import { ErrorBoundary } from "@/components/error-boundary";
import { identifyUser, resetAnalytics, track } from "@/lib/analytics";

// Code-split heavier / rarely-visited routes. Keeps initial bundle small so
// the landing page and the project list (Home) load fast.
const NewJob = lazy(() => import("@/pages/new-job").then((m) => ({ default: m.NewJob })));
const JobDetails = lazy(() =>
  import("@/pages/job-details").then((m) => ({ default: m.JobDetails })),
);
const Account = lazy(() => import("@/pages/account").then((m) => ({ default: m.Account })));
const Admin = lazy(() => import("@/pages/admin").then((m) => ({ default: m.Admin })));
const PrivacyPolicy = lazy(() =>
  import("@/pages/legal").then((m) => ({ default: m.PrivacyPolicy })),
);
const TermsOfService = lazy(() =>
  import("@/pages/legal").then((m) => ({ default: m.TermsOfService })),
);
const CookiePolicy = lazy(() =>
  import("@/pages/legal").then((m) => ({ default: m.CookiePolicy })),
);
const BlogPlaceholder = lazy(() =>
  import("@/pages/landing").then((m) => ({ default: m.BlogPlaceholder })),
);

function RouteFallback() {
  return (
    <div className="flex min-h-[60dvh] items-center justify-center text-muted-foreground">
      Loading…
    </div>
  );
}

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || "/"
    : path;
}

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

if (!clerkPubKey) {
  throw new Error("Missing VITE_CLERK_PUBLISHABLE_KEY");
}

const queryClient = new QueryClient();

const clerkAppearance = {
  theme: shadcn,
  cssLayerName: "clerk",
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: basePath || "/",
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
    socialButtonsPlacement: "top" as const,
  },
  variables: {
    colorPrimary: "hsl(60, 15%, 40%)",
    colorForeground: "hsl(180, 10%, 10%)",
    colorMutedForeground: "hsl(180, 6%, 40%)",
    colorDanger: "hsl(0, 70%, 45%)",
    colorBackground: "hsl(40, 33%, 99%)",
    colorInput: "hsl(40, 33%, 98%)",
    colorInputForeground: "hsl(180, 10%, 10%)",
    colorNeutral: "hsl(40, 10%, 80%)",
    fontFamily: "'Plus Jakarta Sans', sans-serif",
    borderRadius: "0.6rem",
  },
  elements: {
    rootBox: "w-full flex justify-center",
    cardBox: "bg-white rounded-2xl w-[440px] max-w-full overflow-hidden shadow-xl",
    card: "!shadow-none !border-0 !bg-transparent !rounded-none",
    footer: "!shadow-none !border-0 !bg-transparent !rounded-none",
    headerTitle: "font-serif text-2xl text-foreground",
    headerSubtitle: "text-muted-foreground text-sm",
    socialButtonsBlockButton: "border bg-background hover:bg-accent",
    socialButtonsBlockButtonText: "text-foreground font-medium",
    formFieldLabel: "text-foreground text-sm",
    formFieldInput: "bg-background border text-foreground",
    formButtonPrimary: "bg-primary text-primary-foreground hover:bg-primary/90",
    footerActionLink: "text-primary hover:underline",
    footerActionText: "text-muted-foreground",
    dividerText: "text-muted-foreground",
    dividerLine: "bg-border",
    identityPreviewEditButton: "text-primary",
    formFieldSuccessText: "text-primary",
    alertText: "text-foreground",
    alert: "bg-muted",
    otpCodeFieldInput: "bg-background border text-foreground",
    formFieldRow: "",
    main: "",
    logoBox: "mb-2",
    logoImage: "h-8",
  },
};

function SignInPage() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4">
      <SignIn
        routing="path"
        path={`${basePath}/sign-in`}
        signUpUrl={`${basePath}/sign-up`}
        forceRedirectUrl={`${basePath}/app`}
      />
    </div>
  );
}

function SignUpPage() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4">
      <SignUp
        routing="path"
        path={`${basePath}/sign-up`}
        signInUrl={`${basePath}/sign-in`}
        forceRedirectUrl={`${basePath}/app`}
      />
    </div>
  );
}

function HomeRedirect() {
  return (
    <>
      <Show when="signed-in">
        <Redirect to="/app" />
      </Show>
      <Show when="signed-out">
        <Landing />
      </Show>
    </>
  );
}

function Protected({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Show when="signed-in">{children}</Show>
      <Show when="signed-out">
        <Redirect to="/sign-in" />
      </Show>
    </>
  );
}

// Wire Clerk's session JWT into the API client as a Bearer token. We can't
// rely on the __session cookie alone: in the Replit dev preview the app runs
// inside a proxied iframe, and some browsers (or future cookie policy
// changes) can drop or partition the session cookie for cross-origin
// embedding, which would surface as a permanent 401 on every /api/* call
// even though the user appears signed in. An explicit Bearer token does not
// depend on cookie behavior and is what @clerk/express verifies anyway.
function ApiAuthBridge() {
  const { getToken, isLoaded, isSignedIn } = useAuth();
  useEffect(() => {
    if (!isLoaded) return;
    if (isSignedIn) {
      setAuthTokenGetter(() => getToken());
    } else {
      setAuthTokenGetter(null);
    }
    return () => {
      setAuthTokenGetter(null);
    };
  }, [getToken, isLoaded, isSignedIn]);
  return null;
}

function ClerkQueryCacheInvalidator() {
  const { addListener } = useClerk();
  const qc = useQueryClient();
  const prev = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const off = addListener(({ user }) => {
      const id = user?.id ?? null;
      if (prev.current !== undefined && prev.current !== id) {
        qc.clear();
        if (id) {
          identifyUser(id, user?.primaryEmailAddress?.emailAddress);
          if (prev.current === null) track("signed_in");
        } else {
          resetAnalytics();
        }
      } else if (id && prev.current === undefined) {
        identifyUser(id, user?.primaryEmailAddress?.emailAddress);
      }
      prev.current = id;
    });
    return off;
  }, [addListener, qc]);
  return null;
}

function Router() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Switch>
        <Route path="/" component={HomeRedirect} />
        <Route path="/blog" component={BlogPlaceholder} />
        <Route path="/sign-in/*?" component={SignInPage} />
        <Route path="/sign-up/*?" component={SignUpPage} />
        <Route path="/app">
          <Protected>
            <Home />
          </Protected>
        </Route>
        <Route path="/app/jobs/new">
          <Protected>
            <NewJob />
          </Protected>
        </Route>
        <Route path="/app/jobs/:id">
          <Protected>
            <JobDetails />
          </Protected>
        </Route>
        <Route path="/app/account">
          <Protected>
            <Account />
          </Protected>
        </Route>
        <Route path="/app/admin">
          <Protected>
            <Admin />
          </Protected>
        </Route>
        <Route path="/privacy" component={PrivacyPolicy} />
        <Route path="/terms" component={TermsOfService} />
        <Route path="/cookies" component={CookiePolicy} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();
  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      {...(clerkProxyUrl ? { proxyUrl: clerkProxyUrl } : {})}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <QueryClientProvider client={queryClient}>
        <ApiAuthBridge />
        <ClerkQueryCacheInvalidator />
        <TooltipProvider>
          <Router />
          <Toaster />
          <CookieBanner />
        </TooltipProvider>
      </QueryClientProvider>
    </ClerkProvider>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <WouterRouter base={basePath}>
        <ClerkProviderWithRoutes />
      </WouterRouter>
    </ErrorBoundary>
  );
}

export default App;
