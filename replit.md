# Stagify

App web in italiano per home staging fotografico AI: un agente immobiliare carica foto smartphone di stanze vuote o disordinate; Stagify analizza ogni foto (GPT-5.4 vision), costruisce un prompt parametrico con preambolo editoriale fisso + blocco dinamico per stanza, genera anteprime a bassa qualità (gpt-image-1), l'utente approva e poi vengono generate le versioni finali ad alta qualità con watermark "Foto virtualmente arredata".

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `lib/api-spec/openapi.yaml` — contratto API (source of truth, da cui Orval genera hook + Zod)
- `lib/db/src/schema/{jobs,photos}.ts` — schema DB (Drizzle)
- `artifacts/api-server/src/routes/jobs.ts` — tutte le rotte job/photo
- `artifacts/api-server/src/lib/staging.ts` — pipeline AI (vision + prompt + image edit)
- `artifacts/api-server/src/lib/objectStorage.ts` — upload/download GCS via signer interno
- `artifacts/stagify/src/pages/{home,new-job,job-details}.tsx` — UI principale
- `artifacts/stagify/src/index.css` — palette editoriale (cream + olive) e tipografia (Fraunces serif + Plus Jakarta Sans)

## Architecture decisions

- Pipeline foto sequenziale per job (non parallela) per non saturare il rate limit del proxy AI integrations.
- Stato di lavorazione vive sul `Job` (`analyzing|finalizing|previews_ready|finals_ready|error`); guardia 409 contro doppio avvio della stessa pipeline.
- Content-type letto dai metadata GCS dell'oggetto e propagato fino a `toFile`/data-URL — niente assunzioni hard-coded di PNG.
- Preambolo editoriale fisso + blocco dinamico per stanza assemblati in `staging.ts:buildPrompt`, ispirati agli esempi in `attached_assets/Pasted-Make-the-image-look-like-*`.
- Frontend usa esclusivamente hook generati da `@workspace/api-client-react`; nessun `fetch` manuale.

## Product

- Lista progetti con stato visivo, creazione nuovo progetto con drag-and-drop (max 10 foto).
- Workspace job: griglia foto con stati per-foto, anteprime side-by-side before/after, approvazione/rigenerazione, generazione finali, download singolo o "Scarica tutte".
- UI interamente in italiano; watermark "Foto virtualmente arredata" sotto ogni finale (disclosure legale immobiliare).

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

- Dopo aver toccato `lib/api-spec/openapi.yaml`: lanciare `pnpm --filter @workspace/api-spec run codegen`, poi `pnpm run typecheck:libs` prima di typecheck-are gli artifact.
- Dopo aver toccato `lib/db/src/schema/*`: `pnpm --filter @workspace/db run push`.
- Modifiche al codice del server richiedono `restart_workflow "artifacts/api-server: API Server"` (non c'è hot reload, è una build esbuild).
- Il modello immagine di default è `gpt-image-1`; override con env `STAGIFY_IMAGE_MODEL` se serve.
- Le rotte `/jobs/:id/generate-{previews,finals}` e `DELETE /photos/:id` rispondono 409 se il job è già in elaborazione — atteso, non un bug. Per uscire dallo stato bloccato c'è `POST /jobs/:id/cancel`.
- Le pipeline AI girano in background nel processo Node: se il server viene riavviato durante un'elaborazione i job restano in `analyzing`/`finalizing` per sempre. Recovery automatico in `index.ts:recoverStuckJobs()` al boot li resetta a `error`.
- Orval rigenera `lib/api-zod/src/index.ts` ad ogni codegen riportando `export * from "./generated/types"` e rompendo TS2308. Lo script `codegen` ora sovrascrive il file con la versione safe (solo `./generated/api`) prima del typecheck.
- `lib/api-zod/src/index.ts` riesporta solo `./generated/api` (zod values). Non aggiungere `export * from "./generated/types"` perché orval emette interfacce con gli stessi nomi delle const zod (es. `CreateJobBody`), causando TS2308.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
