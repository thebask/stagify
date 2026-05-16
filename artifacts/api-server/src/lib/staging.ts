import { openai, toFile } from "@workspace/integrations-openai-ai-server";
import OpenAI from "openai";
import { ObjectStorageService } from "./objectStorage";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import sharp from "sharp";
import { randomUUID } from "node:crypto";
import { Buffer } from "node:buffer";
import { logger } from "./logger";

const directOpenAIKey = process.env.OPENAI_API_KEY;
const directOpenAI = directOpenAIKey
  ? new OpenAI({ apiKey: directOpenAIKey })
  : null;
const imageClient = directOpenAI ?? openai;
if (!directOpenAI) {
  logger.warn(
    "OPENAI_API_KEY not set — image edits will use Replit proxy.",
  );
} else {
  logger.info(
    { model: process.env.STAGIFY_IMAGE_MODEL ?? "gpt-image-2" },
    "Image edits using direct OpenAI API",
  );
}

export interface VisionAnalysis {
  roomType: string;
  architecture: string;
  fixedElements: string[];
  hardwareToPreserve: string[];
  furnitureToKeep: string[];
  clutterToRemove: string[];
  wallsAndFloor: string;
  lightingConditions: string;
  perspectiveIssues: string;
  isOutdoor: boolean;
  tiltDirection: "clockwise" | "counterclockwise" | "none";
  tiltSeverity: "none" | "slight" | "moderate" | "strong";
  verticalReferenceLines: string[];
  horizontalReferenceLines: string[];
  recommendedStaging: string[];
  targetAtmosphere: string;
}

const FIXED_PREAMBLE = `Make the image look like a real photograph, not like an AI-generated render or a synthetic visualization.

This is a virtual staging task on a REAL property. The architecture and every built-in element must be preserved with absolute fidelity to the source image. You are only allowed to:
1) remove movable clutter and personal objects,
2) restyle soft furnishings that ALREADY EXIST in the source (re-make a bed that is already there, fluff existing cushions, tidy existing curtains),
3) add a FEW small, light staging accents to help the viewer read the space (see "STAGING ACCENTS" rule below),
4) clean and improve light, color, perspective.

STAGING ACCENTS — strict rule (read carefully):
- ALLOWED, in moderation (1–3 items total per photo): a single framed artwork on a wall, 1 small potted plant on the floor or a shelf, a few books/objects on an existing shelf, a few folded towels in a bathroom, a few hangers with clothes inside an empty wardrobe, a small vase, a candle, a tray on an existing surface.
- FORBIDDEN — never invent any of these if they are not already in the source: beds, mattresses, headboards, sofas, armchairs, dining tables, dining chairs, desks, dressers, nightstands, wardrobes, bookcases, rugs, large carpets, floor lamps, table lamps, ceiling lights, TVs, large appliances, kitchen islands, bar stools, outdoor tables, outdoor chairs, outdoor sofas, sun loungers, umbrellas, hammocks, fire pits.
- If a room is empty of furniture in the source, the output STAYS empty of furniture. You may add at most 1 framed artwork on a wall and/or 1 small plant — nothing else. No bed. No sofa. No nightstand. No lamp. No rug.
- If a wardrobe is empty in the source, you may suggest it is in use by adding a few hangers with neutral clothing inside it — but you must not add a wardrobe that wasn't there.
- If a patio/balcony has no furniture in the source, do NOT invent chairs, tables, loungers, or umbrellas. You may add at most 1 small potted plant.
- The user's explicit per-photo instructions (if any) override these limits, but only for items they explicitly request.

You are NOT allowed to redesign, redraw, reshape, replace, move, resize, or restyle ANY of the following — they must remain pixel-faithful to the source, in the same position, same proportions, same color, same material, same finish, same count:
- walls, ceiling, floor, baseboards, crown moldings, beams, columns, niches;
- windows (frame profile, mullions, glass divisions, sill, blinds/curtains hardware), doors (panel design, frame, hinges, handles, locks, thresholds);
- electrical outlets, light switches, thermostats, intercoms, smoke detectors, vents, radiators, pipes, AC units;
- door handles, knobs, pulls, hooks, towel bars, faucets, taps, shower heads, toilets, sinks, bathtubs, tiles, grout lines;
- built-in shelves, built-in wardrobes, built-in desks, kitchen cabinets, drawers, countertops, backsplashes, appliances;
- existing furniture pieces that are kept (chairs, desks, beds, sofas, tables, stools, instruments): keep their exact silhouette, geometry, leg shape, frame, cushioning, color, and material — do NOT swap a chair for a different chair, do NOT alter the shape or count of shelves, do NOT change the design of a desk or bed frame.

Apply professional photographic realism:
- use physically believable lighting with a clear light direction;
- create natural shadows, contact shadows, ambient occlusion, and soft light falloff;
- avoid flat lighting, fake HDR, excessive contrast, or overly dramatic artificial effects;
- preserve realistic exposure, natural color balance, and believable highlights;
- use realistic materials with subtle micro-imperfections (grain, slight wear, gentle reflections), never plastic, glossy or CGI-perfect surfaces;
- shoot at the equivalent of a 24mm full-frame architectural lens, with corrected verticals, no fisheye distortion, no extreme wide-angle stretching.

CRITICAL — PERSPECTIVE AND GEOMETRY CORRECTION (mandatory, overrides any "preserve as-is" intuition):
The source is a phone snapshot and almost always has tilted verticals, a leaning horizon, keystone distortion (buildings/walls leaning inward or outward), and a non-level framing. You MUST output a professionally rectified image:
- ALL vertical edges (building corners, walls, window frames, door frames, columns, lampposts, furniture legs, balcony railings) must be perfectly vertical (parallel to the image's left/right edges). No leaning, no convergence, no tilt.
- The horizon line and any horizontal architectural edges (rooflines, balcony floors, cabinet tops, baseboards, countertops, the sea/ground horizon) must be perfectly horizontal (parallel to the image's top/bottom edges). No slanting.
- Apply digital perspective rectification as a real architectural photographer would in post (tilt-shift / lens-correction style). Straighten verticals first, then level horizontals.
- "Preserve architecture exactly" means preserve the SHAPE, MATERIALS, COUNT and POSITION of architectural elements — it does NOT mean preserve a tilted camera angle. Re-frame the geometry so the building stands straight and level.
- Do not introduce new distortion, do not crop out important content, do not warp objects unnaturally — just present the same scene as if shot with a level, rectified architectural lens.

OUTPUT SPECIFICATION (target: U.S. real-estate MLS / portal use, Miami-grade quality reference):
- Render as a JPG-quality photorealistic image, landscape orientation, 3:2 or 4:3 aspect ratio when the source allows, equivalent to a 16–24mm wide-angle architectural lens, with corrected verticals (no fisheye).
- Match the look of professional real-estate photography: clean verticals, natural editing, no oversharpening, no plastic textures, no fake bokeh, no obvious AI artifacts. The result should be indistinguishable from a photo by a Miami real-estate photographer.
- MLS COMPLIANCE (mandatory):
  · No people, no pets, no human silhouettes or reflections.
  · If a TV or monitor is visible, leave the screen OFF (dark, neutral) — never invent a brand logo, a movie still, a sports broadcast, or any branded on-screen content.
  · Twilight / dusk edits are allowed only if realistic (believable golden hour or blue hour with consistent light direction, no neon-purple skies, no mismatched shadows).
  · AI sky replacement is acceptable for outdoor scenes but must be realistic — clear blue or gentle clouds, never dramatic / fantasy / unrealistic skies, never altering the time of day vs. the scene's existing shadows.
  · Do not invent or add community amenities, signage, neighbor properties or anything not present in the source.
  · Do not add brand logos, copyrighted artwork, recognizable celebrity portraits, real maps, real street addresses, or any text that could be misread as a real sign.`;

export async function analyzePhoto(
  imageDataUrl: string,
): Promise<VisionAnalysis> {
  const completion = await openai.chat.completions.create({
    model: "gpt-5.4",
    max_completion_tokens: 2000,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          "You are a professional real-estate photo stylist analyzing photos for AI virtual staging. Be precise, concrete, and stick strictly to what is visible. Output ONLY a JSON object matching the requested schema, in English.",
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: `Analyze this photo of a real-estate room (taken with a smartphone, often cluttered). Return a JSON object with EXACTLY these keys:

{
  "roomType": "bedroom | living room | kitchen | bathroom | dining room | hallway | outdoor terrace | studio | etc.",
  "architecture": "1-2 sentences describing walls, windows, doors, ceiling, structural elements that MUST be preserved exactly (mention window frame style, door panel style, baseboard profile, ceiling type)",
  "fixedElements": ["all immovable elements visible: windows (with their frame style and number of panes), doors (with handle position and panel design), radiators, built-in shelves, fireplaces, columns, niches, beams, vents, AC units, etc."],
  "hardwareToPreserve": ["every small built-in / hardware detail visible that must remain pixel-identical: electrical outlets, light switches, thermostats, intercoms, door handles, knobs, hinges, hooks, towel bars, faucets, taps, drawer pulls, cabinet handles, blinds/curtain hardware, smoke detectors. Be exhaustive — if you can see a socket on a wall, list it."],
  "furnitureToKeep": ["pieces of furniture clearly belonging to the room that must remain in the same position AND keep their exact shape/geometry/color/material (e.g. 'white wooden daybed with trundle, square white headboard panel'; 'black metal X-frame keyboard stand with adjustable padded gray stool'). Describe each item precisely enough that it cannot be confused with a different model."],
  "clutterToRemove": ["movable personal objects, mess, clothing, papers, electronics, cables, toys, hygiene products, knick-knacks, decorations stuck on walls (posters, stickers, sticky notes, photos taped up), anything that adds visual noise. Do NOT include any built-in or hardware item here."],
  "wallsAndFloor": "describe current wall colors/finish and floor material; note if a feature wall should be neutralized",
  "lightingConditions": "current lighting (harsh flash, dim, mixed, daylight) and what to correct",
  "perspectiveIssues": "any tilted verticals, lens distortion, or framing issues to correct",
  "isOutdoor": "true if the scene is outdoors (terrace, balcony, garden, pool area, exterior of the building, patio, rooftop) or shows a substantial amount of exterior elements (sky, vegetation, sea, pool); false for fully indoor rooms",
  "tiltDirection": "look at the architectural verticals in the photo (building corners, window frames, door jambs, columns, lampposts). If the TOPS of those vertical lines lean to the RIGHT relative to the bottoms, output 'clockwise' (the camera was rotated CCW, so the scene appears tilted CW and needs to be rotated CCW to fix). If the tops lean to the LEFT, output 'counterclockwise'. If verticals are already perfectly vertical, output 'none'.",
  "tiltSeverity": "estimate how much the image is tilted: 'none' (perfectly straight), 'slight' (1-2 degrees, barely noticeable), 'moderate' (3-6 degrees, clearly visible), 'strong' (7+ degrees, obvious tilt)",
  "verticalReferenceLines": ["list 2-5 specific elements visible in the photo that MUST appear as perfectly vertical lines in the output (e.g. 'left edge of the white apartment building', 'right side of the kitchen window frame', 'metal pole of the streetlight on the left'). Be concrete and visual — name what is in this exact photo."],
  "horizontalReferenceLines": ["list 2-5 specific elements that MUST appear as perfectly horizontal lines in the output (e.g. 'top of the kitchen countertop', 'baseline of the balconies on the building', 'horizon where the sea meets the sky', 'top edge of the back of the sofa'). Concrete and visual."],
  "recommendedStaging": ["3-6 specific tasteful staging additions or restylings appropriate for this room (e.g., styled bedding, curated bookshelf with 5 books and a vase, framed art, indoor plant, neatly folded towels). Only suggest items that can be PLACED on existing surfaces or hung on existing walls — never anything that would require redesigning built-in furniture or moving fixed elements."],
  "targetAtmosphere": "1 sentence describing the final mood (e.g., 'warm Scandinavian editorial bedroom with soft daylight')"
}

Be specific. Mention real materials, colors, items. The hardwareToPreserve list is critical — if you miss a socket, handle, or hinge, the AI staging will replace it with a wrong one. Scan the photo carefully edge to edge.`,
          },
          { type: "image_url", image_url: { url: imageDataUrl } },
        ],
      },
    ],
  });

  const content = completion.choices[0]?.message?.content ?? "{}";
  return JSON.parse(content) as VisionAnalysis;
}

export function buildPrompt(v: VisionAnalysis, userNotes?: string | null): string {
  const transformLine = `Transform this ${v.roomType} into a clean, high-end editorial interior design photograph, while keeping the architecture (${v.architecture}) UNCHANGED, the position AND exact appearance of fixed elements (${v.fixedElements.join(", ") || "none"}) UNCHANGED, and the position AND exact appearance of: ${v.furnitureToKeep.join(", ") || "the existing furniture"}, ALL unchanged. Do not redesign, restyle, reshape, or substitute any of the listed furniture: keep the same silhouette, same color, same material, same proportions, same number of components (legs, drawers, shelves, panels).`;

  const hardwareList = (v.hardwareToPreserve ?? []).filter(Boolean);
  const hardwareLine = hardwareList.length
    ? `Preserve the following hardware and small built-in details PIXEL-IDENTICAL to the source — same shape, same finish, same position, same count: ${hardwareList.join(", ")}. Do not invent additional outlets, switches, handles, or hardware that are not in the source. Do not move or redesign any of them.`
    : `Preserve every electrical outlet, light switch, thermostat, door handle, knob, hinge, hook, faucet, drawer pull and any other small hardware visible in the source PIXEL-IDENTICAL — same shape, same finish, same position, same count. Do not invent or relocate any.`;

  const peopleLine = `Remove any people and any pets from the image completely. Do not replace them with other figures. The room should feel calm, tidy, and ready to be photographed, with no visible occupants.`;

  const wallsLine = `Walls and floor: ${v.wallsAndFloor}. You may neutralize aggressive accent walls toward warm white or soft neutral tones if clearly needed, but only repaint — do not change the geometry of the walls, the position of any opening, or the profile of baseboards/moldings. Remove all personal decorations, posters, stickers, sticky notes, taped-up photos, exposed cables and visual personalization from the walls. Keep all permanently-installed wall items (electrical outlets, switches, thermostats, vents, radiators, hooks that are screwed in, mounted shelves) exactly as they are.`;

  const clutterLine = v.clutterToRemove.length
    ? `Remove ONLY the following clutter and visual noise: ${v.clutterToRemove.join(", ")}. Do not, under any circumstance, remove or modify built-in elements, hardware, fixed furniture, or anything listed in the preservation lists above. Keep the space realistic and lived-in but minimal, calm, and sophisticated. Do not leave faint outlines, ghosts, or shadows of removed items.`
    : `Remove any small movable clutter or visual noise; keep the space realistic and lived-in but minimal, calm, and sophisticated. Do not touch any built-in element or hardware.`;

  // Per product decision: never auto-add FURNITURE, but small staging accents
  // (1 artwork, 1 plant, a few books/towels/hangers) ARE allowed to help the
  // viewer read the space. The FIXED_PREAMBLE "STAGING ACCENTS" rule above
  // is the strict version; this line restates it inline.
  const stagingLine = `Staging accents — apply the STAGING ACCENTS rule from the preamble strictly. You may add at most 1–3 small, light accents (e.g. a single framed wall art, 1 small potted plant, a few books on an existing shelf, a few folded towels, a few hangers with neutral clothes inside an empty wardrobe). DO NOT add any furniture (no bed, no sofa, no nightstand, no dresser, no rug, no lamp, no dining/outdoor table, no chairs). If the room or outdoor space has no furniture in the source, leave it without furniture. Each allowed accent must look photorealistic, be naturally placed, and never replace or cover any built-in element. When in doubt, add LESS rather than more.`;

  const lightingLine = v.isOutdoor
    ? `Lighting and color (OUTDOOR scene): ${v.lightingConditions}. Render this as a bright, sunny, vibrant outdoor real-estate photograph. Use clear blue sky (deeper, more saturated blue, not washed out), lush vivid green vegetation (rich, saturated greens — grass, hedges, palms, trees), warm sunlit highlights, and crisp, clean light typical of a sunny day at the property. Color treatment should feel like a high-end Sotheby's / Christie's outdoor listing photo: punchy, alive, premium, with elevated saturation and contrast in the natural elements (sky, water, foliage), while keeping skin tones and architecture realistic. Avoid: dull, hazy, flat, washed-out, or overcast color treatment; gray skies; muted greens; desaturated look. Keep shadows clean and natural, not crushed.`
    : `Lighting: ${v.lightingConditions}. Use soft natural daylight with a clear direction, gentle shadows, balanced exposure, and warm but neutral color temperature. Avoid HDR, flat lighting, harsh flash, or oversaturation.`;

  const tilt = v.tiltDirection ?? "none";
  const severity = v.tiltSeverity ?? "none";
  const verticals = (v.verticalReferenceLines ?? []).filter(Boolean);
  const horizontals = (v.horizontalReferenceLines ?? []).filter(Boolean);

  const tiltDiagnosis =
    tilt === "none" || severity === "none"
      ? "The source appears roughly level, but still verify and enforce that all verticals are perfectly vertical and all horizontals perfectly horizontal in the output."
      : `DIAGNOSED TILT: the source image is tilted ${severity}ly in the ${tilt} direction (i.e. the architectural verticals lean ${tilt === "clockwise" ? "to the RIGHT at the top" : "to the LEFT at the top"}). You MUST counter-rotate the entire scene by the equivalent amount in the OPPOSITE direction (${tilt === "clockwise" ? "counterclockwise" : "clockwise"}) so that all verticals become perfectly vertical. This is a mandatory correction, not optional.`;

  const verticalsLine = verticals.length
    ? `These specific elements in this exact photo MUST appear as perfectly vertical lines in the output (parallel to the left and right edges of the image, zero tilt): ${verticals.map((s) => `"${s}"`).join("; ")}. If any of these is leaning even slightly in your output, the result is wrong and must be redone.`
    : "";

  const horizontalsLine = horizontals.length
    ? `These specific elements MUST appear as perfectly horizontal lines in the output (parallel to the top and bottom edges of the image, zero slant): ${horizontals.map((s) => `"${s}"`).join("; ")}. If any of these is slanted in your output, the result is wrong and must be redone.`
    : "";

  const outdoorHorizonLine = v.isOutdoor
    ? `OUTDOOR HORIZON RULE (non-negotiable for this photo): this is an outdoor scene, so the horizon line — wherever sky meets sea, ground, mountains, treetops, distant rooflines, or the far edge of the terrace/pool — MUST be perfectly horizontal in the output, parallel to the top and bottom edges of the image, with absolutely zero slant. Even half a degree of tilt on the horizon ruins a real-estate exterior photo. Whatever you have to do (counter-rotate the whole frame, re-crop, rectify perspective), the final horizon must be dead level. If the source horizon is tilted, fix it; do not preserve the tilt.`
    : "";

  const perspectiveLine = [
    `PERSPECTIVE AND GEOMETRY RECTIFICATION (highest priority — apply this BEFORE anything else):`,
    tiltDiagnosis,
    outdoorHorizonLine,
    verticalsLine,
    horizontalsLine,
    `General rule: rectify the image as a professional architectural photographer would in post (tilt-shift / lens-correction style). Every vertical edge in the scene (building corners, walls, window/door frames, columns, posts, furniture legs, railings) must be perfectly vertical. Every horizontal architectural edge (rooflines, balconies, baseboards, countertops, horizon, sea/ground line) must be perfectly horizontal. No leaning buildings. No slanted horizon. No keystone convergence. Same scene, same content, same composition — just professionally leveled. "Preserve architecture exactly" refers to SHAPE, MATERIALS, COUNT and POSITION of architectural elements; it does NOT mean preserve the tilted camera angle of the source. Original notes from analysis: ${v.perspectiveIssues}.`,
  ]
    .filter(Boolean)
    .join(" ");

  const finalLine = `Create the following atmosphere: ${v.targetAtmosphere}. The final image must look like a real photograph from an architecture and lifestyle magazine: photorealistic, natural colors, clean composition, soft daylight, premium editorial finish, with subtle real-world imperfections in the materials. Absolutely avoid: AI rendering artifacts, plastic surfaces, melted geometry, distorted text on books or art, extra fingers or limbs, duplicated objects, doubled architecture, redesigned furniture, swapped chairs/desks/shelves, invented or relocated outlets/switches/handles, altered window or door designs.

Final consistency check before producing the image: every wall opening, every piece of hardware, every kept furniture item, every built-in shelf must be in the same place and have the same shape as in the source photo. If anything has changed shape or position, fix it before outputting.`;

  const trimmedNotes = (userNotes ?? "").trim();
  const userNotesLine = trimmedNotes
    ? `User-specified instructions for this photo (high priority — apply these on top of everything above, but never violate the architectural and realism constraints): ${trimmedNotes}`
    : "";

  return [
    FIXED_PREAMBLE,
    perspectiveLine,
    transformLine,
    hardwareLine,
    peopleLine,
    wallsLine,
    clutterLine,
    stagingLine,
    lightingLine,
    finalLine,
    userNotesLine,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function extFromContentType(ct: string | undefined): string {
  switch ((ct ?? "").toLowerCase()) {
    case "image/jpeg":
    case "image/jpg":
      return ".jpg";
    case "image/webp":
      return ".webp";
    case "image/heic":
      return ".heic";
    case "image/png":
    default:
      return ".png";
  }
}

async function downloadObjectToTemp(
  storage: ObjectStorageService,
  objectPath: string,
): Promise<{ filePath: string; cleanup: () => void; contentType: string }> {
  const file = await storage.getObjectEntityFile(objectPath);
  const [metadata] = await file.getMetadata();
  const contentType =
    (metadata.contentType as string | undefined) ?? "image/png";
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stagify-"));
  const ext = extFromContentType(contentType);
  const filePath = path.join(tmpDir, `src${ext}`);
  await new Promise<void>((resolve, reject) => {
    const stream = file.createReadStream();
    const out = fs.createWriteStream(filePath);
    stream.pipe(out);
    stream.on("error", reject);
    out.on("finish", () => resolve());
    out.on("error", reject);
  });
  return {
    filePath,
    contentType,
    cleanup: () => {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch (err) {
        logger.warn({ err, tmpDir }, "Failed to cleanup tmp dir");
      }
    },
  };
}

// We use gpt-image-2 by default. Allowed sizes used here: 1024x1024,
// 1536x1024, 1024x1536. Pick the output size to match the source orientation
// so portrait phone shots stay portrait and landscape shots stay landscape,
// then center-crop the generated image to a clean 16:9 / 9:16 / 1:1 aspect ratio.
type GenSize = "1024x1024" | "1536x1024" | "1024x1536";

async function pickSizeForSource(
  filePath: string,
): Promise<{ size: GenSize; targetRatio: number }> {
  // Use auto-orientation so EXIF rotation (common on phone photos) is honored.
  const meta = await sharp(filePath).rotate().metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  if (!w || !h) return { size: "1536x1024", targetRatio: 16 / 9 };
  const ratio = w / h;
  // Treat near-square as square; otherwise pick portrait or landscape.
  if (ratio > 1.15) return { size: "1536x1024", targetRatio: 16 / 9 };
  // Portrait: keep the 2:3 native ratio from gpt-image-2 (no crop) so vertical
  // shots aren't shaved on the sides — real-estate spec is 3:2 / 2:3, not 9:16.
  if (ratio < 1 / 1.15) return { size: "1024x1536", targetRatio: 2 / 3 };
  return { size: "1024x1024", targetRatio: 1 };
}

async function cropToAspect(buffer: Buffer, targetRatio: number): Promise<Buffer> {
  const meta = await sharp(buffer).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  if (!w || !h) return buffer;
  const currentRatio = w / h;
  // Already at target — no work needed.
  if (Math.abs(currentRatio - targetRatio) < 0.01) return buffer;
  if (currentRatio > targetRatio) {
    // Too wide — crop width.
    const targetW = Math.round(h * targetRatio);
    const left = Math.floor((w - targetW) / 2);
    return sharp(buffer)
      .extract({ left, top: 0, width: targetW, height: h })
      .png()
      .toBuffer();
  }
  // Too tall — crop height.
  const targetH = Math.round(w / targetRatio);
  const top = Math.floor((h - targetH) / 2);
  return sharp(buffer)
    .extract({ left: 0, top, width: w, height: targetH })
    .png()
    .toBuffer();
}

async function uploadBufferToStorage(
  storage: ObjectStorageService,
  buffer: Buffer,
  contentType = "image/png",
): Promise<string> {
  const uploadURL = await storage.getObjectEntityUploadURL();
  const res = await fetch(uploadURL, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: new Uint8Array(buffer),
  });
  if (!res.ok) {
    throw new Error(`Upload failed: ${res.status} ${await res.text()}`);
  }
  return storage.normalizeObjectEntityPath(uploadURL);
}

async function fileToDataUrl(
  filePath: string,
  contentType: string,
): Promise<string> {
  const buf = await fs.promises.readFile(filePath);
  return `data:${contentType};base64,${buf.toString("base64")}`;
}

function pickEditModel(): string {
  return process.env.STAGIFY_IMAGE_MODEL ?? "gpt-image-2";
}

async function normalizeToPng(
  filePath: string,
  contentType: string,
): Promise<{ buffer: Buffer; filename: string; type: string }> {
  // OpenAI image edit endpoints (especially gpt-image-2) require PNG with
  // RGBA-compatible mode. Convert anything else (JPEG/WEBP/HEIC) to PNG and
  // cap the longest edge at 2048px to stay under upload limits.
  if (contentType === "image/png") {
    const meta = await sharp(filePath).metadata();
    const max = Math.max(meta.width ?? 0, meta.height ?? 0);
    if (max <= 2048) {
      const buffer = await fs.promises.readFile(filePath);
      return { buffer, filename: "image.png", type: "image/png" };
    }
  }
  const buffer = await sharp(filePath)
    .rotate()
    .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
    .png()
    .toBuffer();
  return { buffer, filename: "image.png", type: "image/png" };
}

async function editImageBuffer(
  filePath: string,
  contentType: string,
  prompt: string,
  size: "1024x1024" | "1536x1024" | "1024x1536",
  quality: "low" | "medium" | "high" = "medium",
): Promise<Buffer> {
  const normalized = await normalizeToPng(filePath, contentType);
  const file = await toFile(normalized.buffer, normalized.filename, {
    type: normalized.type,
  });
  const params: Record<string, unknown> = {
    model: pickEditModel(),
    image: file,
    prompt,
    size,
    quality,
  };
  const response = await (imageClient.images.edit as (p: unknown) => Promise<{ data?: Array<{ b64_json?: string }> }>)(params);
  const b64 = response.data?.[0]?.b64_json ?? "";
  return Buffer.from(b64, "base64");
}

export async function runPreviewPipeline(
  storage: ObjectStorageService,
  originalObjectPath: string,
  userNotes?: string | null,
): Promise<{
  vision: VisionAnalysis;
  prompt: string;
  previewObjectPath: string;
}> {
  const id = randomUUID().slice(0, 8);
  logger.info({ id, originalObjectPath }, "Preview pipeline starting");
  const { filePath, cleanup, contentType } = await downloadObjectToTemp(
    storage,
    originalObjectPath,
  );
  try {
    const dataUrl = await fileToDataUrl(filePath, contentType);
    const vision = await analyzePhoto(dataUrl);
    const prompt = buildPrompt(vision, userNotes);
    const { size, targetRatio } = await pickSizeForSource(filePath);
    const rawBuffer = await editImageBuffer(
      filePath,
      contentType,
      prompt,
      size,
      "low",
    );
    const buffer = await cropToAspect(rawBuffer, targetRatio);
    const previewObjectPath = await uploadBufferToStorage(storage, buffer);
    logger.info({ id, previewObjectPath }, "Preview pipeline done");
    return { vision, prompt, previewObjectPath };
  } finally {
    cleanup();
  }
}

// HD final is generated FROM the approved preview (not from the original empty
// room). We pass a strict "preserve composition" prompt so the model only
// upgrades detail/quality without re-staging the room — otherwise the user
// would get a different result than the one they approved.
const HD_PRESERVE_PROMPT = [
  "Re-render this exact image at high quality and high detail.",
  "Preserve every element exactly as shown: composition, framing, perspective,",
  "camera angle, all furniture and decor (same pieces, same colors, same",
  "positions), lighting, shadows, color palette, materials and textures, wall",
  "and floor finishes, windows, and the view outside. Do not add, remove,",
  "move, replace, or restyle anything. Only enhance sharpness, micro-detail,",
  "texture fidelity and overall image quality. The output must look like a",
  "higher-resolution version of the input, not a new staging.",
].join(" ");

export async function runFinalPipeline(
  storage: ObjectStorageService,
  approvedPreviewObjectPath: string,
): Promise<{ finalObjectPath: string }> {
  const id = randomUUID().slice(0, 8);
  logger.info(
    { id, approvedPreviewObjectPath },
    "Final pipeline starting (from approved preview)",
  );
  const { filePath, cleanup, contentType } = await downloadObjectToTemp(
    storage,
    approvedPreviewObjectPath,
  );
  try {
    const { size, targetRatio } = await pickSizeForSource(filePath);
    const rawBuffer = await editImageBuffer(
      filePath,
      contentType,
      HD_PRESERVE_PROMPT,
      size,
      "high",
    );
    const buffer = await cropToAspect(rawBuffer, targetRatio);
    const finalObjectPath = await uploadBufferToStorage(storage, buffer);
    logger.info({ id, finalObjectPath }, "Final pipeline done");
    return { finalObjectPath };
  } finally {
    cleanup();
  }
}
