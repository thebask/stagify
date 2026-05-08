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
} from "lucide-react";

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
            href="#come-funziona"
            className="hidden md:inline text-sm text-muted-foreground hover:text-foreground"
          >
            Come funziona
          </a>
          <a
            href="#prezzi"
            className="hidden md:inline text-sm text-muted-foreground hover:text-foreground"
          >
            Prezzi
          </a>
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
            Accedi
          </Link>
          <Link
            href="/sign-up"
            className="text-sm font-medium bg-primary text-primary-foreground px-4 py-2 rounded-md hover:bg-primary/90"
          >
            Inizia gratis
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
          AI Home Staging — istantaneo, editoriale
        </div>
        <h1 className="font-serif text-5xl md:text-7xl leading-tight tracking-tight max-w-4xl mx-auto mb-6">
          Trasforma stanze vuote in case da rivista,
          <span className="italic text-primary"> in 60 secondi.</span>
        </h1>
        <p className="text-lg md:text-xl text-muted-foreground max-w-2xl mx-auto mb-10">
          Carica una foto dello smartphone. Stagify la arreda virtualmente con
          uno stile editoriale, pronta per il portale immobiliare.
        </p>
        <div className="flex flex-col sm:flex-row gap-4 justify-center">
          <Link
            href="/sign-up"
            className="inline-flex items-center justify-center gap-2 bg-primary text-primary-foreground px-8 py-3 rounded-md text-base font-medium hover:bg-primary/90"
          >
            Prova gratis (3 foto)
            <ArrowRight className="w-4 h-4" />
          </Link>
          <a
            href="#come-funziona"
            className="inline-flex items-center justify-center gap-2 border px-8 py-3 rounded-md text-base font-medium hover:bg-accent"
          >
            Scopri come funziona
          </a>
        </div>
        <p className="text-xs text-muted-foreground mt-4">
          Nessuna carta richiesta · Watermark legale "Foto virtualmente arredata"
        </p>
      </div>
    </section>
  );
}

function BeforeAfter() {
  return (
    <section className="container mx-auto px-6 pb-24">
      <div className="grid md:grid-cols-2 gap-6 max-w-5xl mx-auto">
        {[
          { label: "Prima", img: "https://images.unsplash.com/photo-1527030280862-64139fba04ca?w=900&q=80" },
          { label: "Dopo", img: "https://images.unsplash.com/photo-1505691938895-1758d7feb511?w=900&q=80" },
        ].map((item) => (
          <div
            key={item.label}
            className="relative rounded-2xl overflow-hidden border shadow-sm aspect-[4/3] bg-muted"
          >
            <img src={item.img} alt={item.label} className="w-full h-full object-cover" />
            <div className="absolute top-4 left-4 bg-background/90 backdrop-blur px-3 py-1 rounded-full text-xs font-medium">
              {item.label}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function HowItWorks() {
  const steps = [
    {
      icon: Camera,
      title: "1. Carica le foto",
      body: "Trascina fino a 10 foto dello smartphone. Stanze vuote, disordinate o in costruzione.",
    },
    {
      icon: Wand2,
      title: "2. L'AI arreda ogni stanza",
      body: "Vision analizza la foto, costruisce un prompt editoriale e genera l'anteprima.",
    },
    {
      icon: Download,
      title: "3. Approva e scarica",
      body: "Approvi le anteprime che ti piacciono, generi i file finali in alta risoluzione e li scarichi.",
    },
  ];
  return (
    <section id="come-funziona" className="bg-muted/30 py-24">
      <div className="container mx-auto px-6">
        <div className="text-center mb-16">
          <h2 className="font-serif text-4xl md:text-5xl mb-4">Come funziona</h2>
          <p className="text-muted-foreground max-w-xl mx-auto">
            Dal cantiere al portale immobiliare in tre passaggi.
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

function ForWho() {
  const items = [
    { icon: HomeIcon, title: "Agenti immobiliari", body: "Vendi più velocemente con foto che fanno cliccare l'annuncio." },
    { icon: Building2, title: "Agenzie", body: "Standard fotografico uniforme su tutto il portafoglio, senza fotografo." },
    { icon: Camera, title: "Fotografi e architetti", body: "Aggiungi un servizio di staging digitale al tuo listino." },
  ];
  return (
    <section className="container mx-auto px-6 py-24">
      <div className="text-center mb-16">
        <h2 className="font-serif text-4xl md:text-5xl mb-4">Per chi è</h2>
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

function Pricing() {
  const packs = [
    { label: "Starter", credits: 10, price: 9, features: ["10 foto generate", "Watermark legale", "Download HD"] },
    { label: "Pro", credits: 50, price: 29, features: ["50 foto generate", "Watermark legale", "Download HD", "Priorità email"], featured: true },
    { label: "Studio", credits: 200, price: 99, features: ["200 foto generate", "Watermark legale", "Download HD", "Supporto dedicato"] },
  ];
  return (
    <section id="prezzi" className="bg-muted/30 py-24">
      <div className="container mx-auto px-6">
        <div className="text-center mb-12">
          <h2 className="font-serif text-4xl md:text-5xl mb-4">Prezzi semplici</h2>
          <p className="text-muted-foreground max-w-xl mx-auto">
            Paghi solo le foto che generi. Nessun abbonamento. I crediti non
            scadono.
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
                  Più scelto
                </div>
              )}
              <div className="font-serif text-xl mb-1">{p.label}</div>
              <div className="text-4xl font-serif mb-1">€ {p.price}</div>
              <div className="text-xs text-muted-foreground mb-6">
                {p.credits} foto · una tantum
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
                Inizia
              </Link>
            </div>
          ))}
        </div>
        <p className="text-xs text-center text-muted-foreground mt-8">
          Tutti i nuovi account ricevono 3 foto gratis per provare.
        </p>
      </div>
    </section>
  );
}

function Testimonials() {
  const items = [
    {
      quote:
        "Ho venduto un trilocale in 11 giorni grazie alle foto Stagify. I clienti vedono il potenziale, non i lavori in corso.",
      name: "Giulia R., Milano",
    },
    {
      quote:
        "Lo uso prima di ogni open house. Il portale immobiliare ha CTR triplicato.",
      name: "Marco T., Torino",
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
      q: "È legale usare foto generate dall'AI nei portali immobiliari?",
      a: "Sì, a patto di indicarlo. Stagify aggiunge automaticamente il watermark 'Foto virtualmente arredata' a ogni file finale, in linea con le linee guida dei principali portali italiani.",
    },
    {
      q: "Quante foto posso caricare per progetto?",
      a: "Fino a 10 foto per progetto. Puoi creare quanti progetti vuoi.",
    },
    {
      q: "Cosa succede se l'anteprima non mi piace?",
      a: "Puoi rigenerare l'anteprima quante volte vuoi (ogni rigenerazione costa 1 credito). Se non approvi non genera la versione finale.",
    },
    {
      q: "I crediti scadono?",
      a: "No, i crediti restano sul tuo account a vita.",
    },
  ];
  return (
    <section id="faq" className="bg-muted/30 py-24">
      <div className="container mx-auto px-6 max-w-3xl">
        <h2 className="font-serif text-4xl md:text-5xl mb-12 text-center">
          Domande frequenti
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
          Inizia oggi, vendi prima.
        </h2>
        <p className="opacity-80 max-w-xl mx-auto mb-8">
          Registrati e ricevi 3 foto gratis. Senza carta. Senza abbonamento.
        </p>
        <Link
          href="/sign-up"
          className="inline-flex items-center gap-2 bg-background text-foreground px-8 py-3 rounded-md font-medium hover:opacity-90"
        >
          Crea account gratuito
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
            Home staging fotografico AI per il mercato italiano.
          </p>
        </div>
        <div>
          <div className="font-medium mb-3">Prodotto</div>
          <ul className="space-y-2 text-muted-foreground">
            <li><a href="#come-funziona" className="hover:text-foreground">Come funziona</a></li>
            <li><a href="#prezzi" className="hover:text-foreground">Prezzi</a></li>
            <li><a href="#faq" className="hover:text-foreground">FAQ</a></li>
            <li><Link href="/blog" className="hover:text-foreground">Blog</Link></li>
          </ul>
        </div>
        <div>
          <div className="font-medium mb-3">Legale</div>
          <ul className="space-y-2 text-muted-foreground">
            <li>Termini</li>
            <li>Privacy</li>
            <li>Cookie</li>
          </ul>
        </div>
      </div>
      <div className="container mx-auto px-6 mt-10 pt-6 border-t text-xs text-muted-foreground text-center">
        &copy; {new Date().getFullYear()} Stagify · Tutti i diritti riservati ·
        Le foto generate sono identificate con watermark "Foto virtualmente
        arredata".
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
      <HowItWorks />
      <ForWho />
      <Pricing />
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
        <h1 className="font-serif text-4xl mb-4">Il blog sta arrivando</h1>
        <p className="text-muted-foreground">
          Stiamo scrivendo guide su home staging digitale, pricing immobiliare e
          conversione degli annunci. Torna presto.
        </p>
        <Link
          href="/"
          className="mt-8 inline-block text-primary hover:underline"
        >
          ← Torna alla home
        </Link>
      </main>
      <Footer />
    </div>
  );
}
