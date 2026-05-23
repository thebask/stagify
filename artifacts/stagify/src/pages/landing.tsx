import { Link } from "wouter";
import {
  Sparkles,
  Camera,
  Wand2,
  Download,
  Home as HomeIcon,
  Building2,
  Check,
  ArrowRight,
  RefreshCw,
  Eye,
} from "lucide-react";
import beforeKitchen from "@assets/5840e605-f0c3-4aa3-ac3a-34611cb93c3f_1778203891105.avif";
import afterKitchen from "@assets/a5eb5b06-1690-4482-9721-72d48eed2e62_1778203869616.png";
import { paymentsEnabled, betaContactEmail } from "@/lib/payments";
import { useGetHomepage } from "@workspace/api-client-react";

// Public landing-page data hook. Returns one entry per known slot with
// `assigned: false` for empty ones, so the landing can decide between the
// admin-curated photo or a default fallback per slot.
function useLandingSlots() {
  const { data } = useGetHomepage();
  const map = new Map((data ?? []).map((s) => [s.slot, s]));
  const get = (slot: string) => {
    const s = map.get(slot);
    return s && s.assigned ? s : null;
  };
  return {
    hero_before: get("hero_before"),
    hero_after: get("hero_after"),
    tour: ["tour_1", "tour_2", "tour_3", "tour_4", "tour_5"]
      .map((s) => get(s))
      .filter((s): s is NonNullable<ReturnType<typeof get>> => s != null),
  };
}

const basePath = import.meta.env.BASE_URL;

function Header() {
  return (
    <header className="sticky top-0 z-50 w-full border-b bg-background/80 backdrop-blur-sm">
      <div className="container mx-auto px-6 h-16 flex items-center justify-between">
        <Link
          href="/"
          className="font-serif text-2xl tracking-tight text-primary"
        >
          Stagify
        </Link>
        <nav className="flex items-center gap-6">
          <a
            href="#how-it-works"
            className="hidden md:inline text-sm text-muted-foreground hover:text-foreground"
          >
            How it works
          </a>
          {paymentsEnabled && (
            <a
              href="#pricing"
              className="hidden md:inline text-sm text-muted-foreground hover:text-foreground"
            >
              Pricing
            </a>
          )}
          <a
            href="#faq"
            className="hidden md:inline text-sm text-muted-foreground hover:text-foreground"
          >
            FAQ
          </a>
          <Link
            href="/sign-in"
            className="text-sm font-medium text-foreground hover:underline"
          >
            Sign in
          </Link>
          <Link
            href="/sign-up"
            className="text-sm font-medium bg-primary text-primary-foreground px-4 py-2 rounded-md hover:bg-primary/90"
          >
            Start free
          </Link>
        </nav>
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div className="container mx-auto px-6 py-24 md:py-32 text-center">
        <div className="inline-flex items-center gap-2 px-3 py-1 bg-primary/10 text-primary rounded-full text-xs font-medium mb-6">
          <Sparkles className="w-3.5 h-3.5" />
          AI Home Staging — instant, editorial
        </div>
        <h1 className="font-serif text-5xl md:text-7xl leading-tight tracking-tight max-w-4xl mx-auto mb-6">
          Turn messy rooms into magazine-worthy listings,
          <span className="italic text-primary"> in 60 seconds.</span>
        </h1>
        <p className="text-lg md:text-xl text-muted-foreground max-w-2xl mx-auto mb-10">
          Upload a phone photo. Stagify virtually furnishes it in an editorial
          style, ready for the MLS or Zillow.
        </p>
        <div className="flex flex-col sm:flex-row gap-4 justify-center">
          <Link
            href="/sign-up"
            className="inline-flex items-center justify-center gap-2 bg-primary text-primary-foreground px-8 py-3 rounded-md text-base font-medium hover:bg-primary/90"
          >
            Try free (5 photos)
            <ArrowRight className="w-4 h-4" />
          </Link>
          <a
            href="#how-it-works"
            className="inline-flex items-center justify-center gap-2 border px-8 py-3 rounded-md text-base font-medium hover:bg-accent"
          >
            See how it works
          </a>
        </div>
        <p className="text-xs text-muted-foreground mt-4">
          No credit card required · Disclosure watermark "Virtually staged photo"
        </p>
      </div>
    </section>
  );
}

function BeforeAfter() {
  const { hero_before, hero_after } = useLandingSlots();
  const items: Array<{ label: string; src: string }> = [
    {
      label: "Before",
      src: hero_before ? (hero_before.beforeUrl ?? beforeKitchen) : beforeKitchen,
    },
    {
      label: "After",
      src: hero_after ? (hero_after.afterUrl ?? afterKitchen) : afterKitchen,
    },
  ];
  return (
    <section className="container mx-auto px-6 pb-24">
      <div className="grid md:grid-cols-2 gap-6 max-w-5xl mx-auto">
        {items.map((item) => (
          <div
            key={item.label}
            className="relative rounded-2xl overflow-hidden border shadow-sm aspect-[4/3] bg-muted"
          >
            <img
              src={item.src}
              alt={item.label}
              className="w-full h-full object-cover"
              loading="lazy"
            />
            <div className="absolute top-4 left-4 bg-background/90 backdrop-blur px-3 py-1 rounded-full text-xs font-medium">
              {item.label}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// Editorial tour section: highlights the level of detail Stagify reaches.
// Only renders when the admin has assigned at least 3 tour slots — otherwise
// it would look half-empty on the landing.
function Tour() {
  const { tour } = useLandingSlots();
  if (tour.length < 3) return null;
  return (
    <section className="bg-muted/30 py-24">
      <div className="container mx-auto px-6">
        <div className="max-w-3xl mx-auto text-center mb-14">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium uppercase tracking-wider mb-4">
            <Eye className="w-3 h-3" /> Attention to detail
          </div>
          <h2 className="font-serif text-4xl md:text-5xl mb-4 leading-tight">
            Take the tour.
          </h2>
          <p className="text-muted-foreground text-base md:text-lg">
            We sweat the small stuff — the way a throw pillow catches the
            light, the angle of a chair, the bowl of fruit you didn't ask for
            but suddenly can't unsee. Every render is photographed-not-rendered
            on purpose, so a listing scrolls right past the AI radar.
          </p>
        </div>
        <div
          className={`grid gap-5 max-w-6xl mx-auto ${
            tour.length === 3
              ? "grid-cols-1 md:grid-cols-3"
              : tour.length === 4
                ? "grid-cols-2 md:grid-cols-4"
                : "grid-cols-2 md:grid-cols-3 lg:grid-cols-5"
          }`}
        >
          {tour.map((t) => (
            <figure
              key={t.slot}
              className="group relative rounded-2xl overflow-hidden border bg-card shadow-sm"
            >
              <div className="aspect-[4/5] bg-muted overflow-hidden">
                {t.afterUrl && (
                  <img
                    src={t.afterUrl}
                    alt={t.name ?? "Staged room detail"}
                    className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-[1.03]"
                    loading="lazy"
                  />
                )}
              </div>
              {t.caption && (
                <figcaption className="px-4 py-3 text-sm text-muted-foreground border-t bg-background/60 backdrop-blur">
                  {t.caption}
                </figcaption>
              )}
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}

function HowItWorks() {
  const steps = [
    {
      icon: Camera,
      title: "1. Upload your photos",
      body: "Drag in up to 10 phone photos. Empty rooms, cluttered spaces, or new construction.",
    },
    {
      icon: Wand2,
      title: "2. AI stages every room",
      body: "Vision analyzes the photo, builds an editorial prompt, and generates a preview.",
    },
    {
      icon: Download,
      title: "3. Approve & download",
      body: "Approve the previews you like, generate high-resolution finals, and download them.",
    },
  ];
  return (
    <section id="how-it-works" className="bg-muted/30 py-24">
      <div className="container mx-auto px-6">
        <div className="text-center mb-16">
          <h2 className="font-serif text-4xl md:text-5xl mb-4">How it works</h2>
          <p className="text-muted-foreground max-w-xl mx-auto">
            From walkthrough photos to listing-ready images in three steps.
          </p>
        </div>
        <div className="grid md:grid-cols-3 gap-6 max-w-5xl mx-auto">
          {steps.map((s) => (
            <div key={s.title} className="bg-card border rounded-2xl p-8">
              <div className="w-12 h-12 rounded-full bg-primary/10 text-primary flex items-center justify-center mb-5">
                <s.icon className="w-5 h-5" />
              </div>
              <h3 className="font-serif text-xl mb-2">{s.title}</h3>
              <p className="text-sm text-muted-foreground">{s.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function FiveTries() {
  const tries = [
    { n: 1, label: "Sofa in the fireplace", tone: "muted" },
    { n: 2, label: "A bit better", tone: "muted" },
    { n: 3, label: "Almost there", tone: "muted" },
    { n: 4, label: "Warmer, please", tone: "muted" },
    { n: 5, label: "Listing-ready", tone: "primary" },
  ];
  return (
    <section className="container mx-auto px-6 py-24">
      <div className="max-w-5xl mx-auto grid md:grid-cols-2 gap-12 items-center">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium uppercase tracking-wider mb-4">
            <RefreshCw className="w-3 h-3" /> 5 tries are on us
          </div>
          <h2 className="font-serif text-4xl md:text-5xl mb-4 leading-tight">
            AI doesn't always nail it
            <br />
            on the first try.
          </h2>
          <p className="text-muted-foreground mb-4">
            Sometimes the sofa ends up where the dog used to sleep. So 1 credit
            doesn't buy you 1 photo — it buys you{" "}
            <span className="text-foreground font-medium">5 attempts</span> on
            the same room. The first preview, plus 4 free regenerations to
            nudge the AI toward what you actually had in mind.
          </p>
          <p className="text-sm text-muted-foreground">
            Change the style, swap the sofa, ask for more light — until the
            shot is listing-ready. Only the 6th try uses a new credit, and
            then you get 4 free again.
          </p>
        </div>

        <div className="relative">
          <div className="grid grid-cols-5 gap-2 sm:gap-3">
            {tries.map((t) => (
              <div
                key={t.n}
                className={`aspect-[3/4] rounded-xl border flex flex-col items-center justify-between p-2 sm:p-3 text-center transition ${
                  t.tone === "primary"
                    ? "bg-primary text-primary-foreground border-primary shadow-lg scale-105"
                    : "bg-card text-muted-foreground border-border"
                }`}
              >
                <div
                  className={`text-[10px] uppercase tracking-wider font-medium ${
                    t.tone === "primary" ? "opacity-90" : "opacity-60"
                  }`}
                >
                  Try {t.n}
                </div>
                <div className="flex-1 flex items-center justify-center">
                  {t.tone === "primary" ? (
                    <Check className="w-6 h-6 sm:w-8 sm:h-8" strokeWidth={2.5} />
                  ) : (
                    <RefreshCw className="w-4 h-4 sm:w-5 sm:h-5 opacity-50" />
                  )}
                </div>
                <div className="text-[9px] sm:text-[10px] leading-tight font-medium min-h-[2.2em]">
                  {t.label}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 flex items-center justify-between text-xs text-muted-foreground px-1">
            <span>1 credit</span>
            <span className="font-medium text-primary">
              = up to 5 attempts on the same photo
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

function ForWho() {
  const items = [
    { icon: HomeIcon, title: "Real estate agents", body: "Sell faster with photos that make buyers click your listing." },
    { icon: Building2, title: "Brokerages", body: "Consistent photography across your entire portfolio — without a photographer." },
    { icon: Camera, title: "Photographers & architects", body: "Add a digital staging service to your offering." },
  ];
  return (
    <section className="container mx-auto px-6 py-24">
      <div className="text-center mb-16">
        <h2 className="font-serif text-4xl md:text-5xl mb-4">Who it's for</h2>
      </div>
      <div className="grid md:grid-cols-3 gap-6 max-w-5xl mx-auto">
        {items.map((it) => (
          <div key={it.title} className="border rounded-2xl p-8 bg-background">
            <it.icon className="w-7 h-7 text-primary mb-4" />
            <h3 className="font-serif text-xl mb-2">{it.title}</h3>
            <p className="text-sm text-muted-foreground">{it.body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function BetaNotice() {
  return (
    <section id="pricing" className="bg-muted/30 py-24">
      <div className="container mx-auto px-6 max-w-3xl text-center">
        <div className="inline-block px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium uppercase tracking-wider mb-4">
          Private beta
        </div>
        <h2 className="font-serif text-4xl md:text-5xl mb-4">Free during the beta</h2>
        <p className="text-muted-foreground mb-6">
          Stagify is currently invite-only. Every new account gets free credits to test the full workflow.
          No credit card required, no commitment.
        </p>
        {betaContactEmail && (
          <a
            href={`mailto:${betaContactEmail}?subject=Stagify%20beta%20access`}
            className="inline-block bg-primary text-primary-foreground px-6 py-3 rounded-md text-sm font-medium hover:bg-primary/90"
          >
            Request beta access
          </a>
        )}
      </div>
    </section>
  );
}

function Pricing() {
  const packs = [
    { label: "Starter", credits: 40, photos: 10, price: 9, features: ["Up to 10 complete photos", "1 cr / preview · 3 cr / HD render", "Disclosure watermark", "HD download"] },
    { label: "Pro", credits: 200, photos: 50, price: 29, features: ["Up to 50 complete photos", "1 cr / preview · 3 cr / HD render", "Disclosure watermark", "HD download", "Priority email support"], featured: true },
    { label: "Studio", credits: 800, photos: 200, price: 99, features: ["Up to 200 complete photos", "1 cr / preview · 3 cr / HD render", "Disclosure watermark", "HD download", "Dedicated support"] },
  ];
  return (
    <section id="pricing" className="bg-muted/30 py-24">
      <div className="container mx-auto px-6">
        <div className="text-center mb-12">
          <h2 className="font-serif text-4xl md:text-5xl mb-4">Simple pricing</h2>
          <p className="text-muted-foreground max-w-xl mx-auto">
            Pay only for the photos you generate. No subscription. Credits never
            expire.
          </p>
        </div>
        <div className="grid md:grid-cols-3 gap-6 max-w-5xl mx-auto">
          {packs.map((p) => (
            <div
              key={p.label}
              className={`border rounded-2xl p-8 bg-card flex flex-col ${
                p.featured ? "border-primary shadow-lg ring-1 ring-primary/20" : ""
              }`}
            >
              {p.featured && (
                <div className="text-xs font-medium text-primary mb-2">
                  Most popular
                </div>
              )}
              <div className="font-serif text-xl mb-1">{p.label}</div>
              <div className="text-4xl font-serif mb-1">${p.price}</div>
              <div className="text-xs text-muted-foreground mb-6">
                {p.credits} credits · {p.photos} complete photos · one-time
              </div>
              <ul className="space-y-2 mb-8 text-sm">
                {p.features.map((f) => (
                  <li key={f} className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-primary mt-0.5" /> {f}
                  </li>
                ))}
              </ul>
              <Link
                href="/sign-up"
                className="mt-auto block text-center bg-primary text-primary-foreground py-2.5 rounded-md text-sm font-medium hover:bg-primary/90"
              >
                Get started
              </Link>
            </div>
          ))}
        </div>
        <p className="text-xs text-center text-muted-foreground mt-8">
          Every new account gets 5 free photos to try it out.
        </p>
      </div>
    </section>
  );
}

function Testimonials() {
  const items = [
    {
      quote:
        "I closed a 2-bedroom condo in 11 days thanks to Stagify photos. Buyers see the potential, not the construction dust.",
      name: "Jenna R., Austin, TX",
    },
    {
      quote:
        "I run it before every open house. Our Zillow click-through rate has tripled.",
      name: "Mark T., Denver, CO",
    },
  ];
  return (
    <section className="container mx-auto px-6 py-24">
      <div className="grid md:grid-cols-2 gap-6 max-w-5xl mx-auto">
        {items.map((t) => (
          <blockquote
            key={t.name}
            className="border-l-4 border-primary/30 pl-6 py-2"
          >
            <p className="font-serif text-xl italic mb-3">"{t.quote}"</p>
            <footer className="text-sm text-muted-foreground">
              — {t.name}
            </footer>
          </blockquote>
        ))}
      </div>
    </section>
  );
}

function Faq() {
  const items = [
    {
      q: "Is it legal to use AI-generated photos in MLS listings?",
      a: "Yes, as long as it's disclosed. Stagify automatically adds a 'Virtually staged photo' watermark to every final image, in line with NAR guidance and most MLS rules.",
    },
    {
      q: "How many photos can I upload per project?",
      a: "There's no limit — upload as many photos as you need per project, and create as many projects as you want.",
    },
    {
      q: "What if I don't like the preview? Do I have to pay again?",
      a: "Honestly? AI doesn't always nail it on the first try — sometimes the sofa ends up where the dog used to sleep. That's why 1 credit actually buys you 5 attempts on the same photo: the first preview, plus 4 free regenerations on us. Only the 5th regeneration costs another credit, and then you get 4 more free again. Take all the time you need to get the room exactly right.",
    },
    {
      q: "How are credits charged?",
      a: "1 credit per preview (which includes up to 4 free regenerations on the same photo), 2 credits per HD render, 4 credits per Ultra render. You only pay for the tiers you choose, in any combination. If a render fails for technical reasons, the credits are refunded automatically.",
    },
    {
      q: "Do credits expire?",
      a: "No, credits stay on your account forever.",
    },
  ];
  return (
    <section id="faq" className="bg-muted/30 py-24">
      <div className="container mx-auto px-6 max-w-3xl">
        <h2 className="font-serif text-4xl md:text-5xl mb-12 text-center">
          Frequently asked questions
        </h2>
        <div className="space-y-4">
          {items.map((it) => (
            <details
              key={it.q}
              className="bg-card border rounded-xl p-5 group"
            >
              <summary className="font-medium cursor-pointer list-none flex justify-between items-center">
                {it.q}
                <span className="text-primary group-open:rotate-45 transition-transform">+</span>
              </summary>
              <p className="text-sm text-muted-foreground mt-3 leading-relaxed">
                {it.a}
              </p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function CTA() {
  return (
    <section className="container mx-auto px-6 py-24">
      <div className="bg-primary text-primary-foreground rounded-3xl p-12 md:p-16 text-center">
        <h2 className="font-serif text-4xl md:text-5xl mb-4">
          Start today, sell sooner.
        </h2>
        <p className="opacity-80 max-w-xl mx-auto mb-8">
          Sign up and get 5 free photos. No credit card. No subscription.
        </p>
        <Link
          href="/sign-up"
          className="inline-flex items-center gap-2 bg-background text-foreground px-8 py-3 rounded-md font-medium hover:opacity-90"
        >
          Create free account
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="border-t py-12 bg-background">
      <div className="container mx-auto px-6 grid md:grid-cols-3 gap-8 text-sm">
        <div>
          <div className="font-serif text-2xl text-primary mb-2">Stagify</div>
          <p className="text-muted-foreground">
            AI virtual staging for U.S. real estate professionals.
          </p>
        </div>
        <div>
          <div className="font-medium mb-3">Product</div>
          <ul className="space-y-2 text-muted-foreground">
            <li><a href="#how-it-works" className="hover:text-foreground">How it works</a></li>
            {paymentsEnabled && <li><a href="#pricing" className="hover:text-foreground">Pricing</a></li>}
            <li><a href="#faq" className="hover:text-foreground">FAQ</a></li>
            <li><Link href="/blog" className="hover:text-foreground">Blog</Link></li>
          </ul>
        </div>
        <div>
          <div className="font-medium mb-3">Legal</div>
          <ul className="space-y-2 text-muted-foreground">
            <li><Link href="/terms" className="hover:text-foreground">Terms of Service</Link></li>
            <li><Link href="/privacy" className="hover:text-foreground">Privacy Policy</Link></li>
            <li><Link href="/cookies" className="hover:text-foreground">Cookie Policy</Link></li>
          </ul>
        </div>
      </div>
      <div className="container mx-auto px-6 mt-10 pt-6 border-t text-xs text-muted-foreground text-center">
        &copy; {new Date().getFullYear()} Stagify · All rights reserved ·
        Generated images are marked with a "Virtually staged photo" watermark.
      </div>
      {/* basePath: {basePath} (prevent unused) */}
      <span className="hidden">{basePath}</span>
    </footer>
  );
}

export function Landing() {
  return (
    <div className="min-h-[100dvh] bg-background flex flex-col">
      <Header />
      <Hero />
      <BeforeAfter />
      <Tour />
      <HowItWorks />
      <FiveTries />
      <ForWho />
      {paymentsEnabled ? <Pricing /> : <BetaNotice />}
      <Testimonials />
      <Faq />
      <CTA />
      <Footer />
    </div>
  );
}

export function BlogPlaceholder() {
  return (
    <div className="min-h-[100dvh] bg-background flex flex-col">
      <Header />
      <main className="flex-1 container mx-auto px-6 py-24 text-center max-w-2xl">
        <h1 className="font-serif text-4xl mb-4">The blog is coming</h1>
        <p className="text-muted-foreground">
          We're writing guides on virtual staging, real-estate pricing, and
          listing conversion. Check back soon.
        </p>
        <Link
          href="/"
          className="mt-8 inline-block text-primary hover:underline"
        >
          ← Back to home
        </Link>
      </main>
      <Footer />
    </div>
  );
}
