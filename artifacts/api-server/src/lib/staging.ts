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
  tiltAngleDegrees: number;
  verticalReferenceLines: string[];
  horizontalReferenceLines: string[];
  recommendedStaging: string[];
  targetAtmosphere: string;
  // True if the user notes EXPLICITLY forbid adding any decor/staging
  // (e.g. "do not add any decor or plants", "non aggiungere niente",
  // "no decoraciones"). Detected by the vision model so it works
  // multilingually. When true, we bypass BOTH the per-project committed
  // accents AND the default "add 1-3 accents" rule — and we do NOT
  // commit any new accents from this photo to the project memory.
  userForbidsStaging?: boolean;
}

const FIXED_PREAMBLE = `Make the image look like a real photograph, not like an AI-generated render or a synthetic visualization.

This is a virtual staging task on a REAL property. The architecture and every built-in element must be preserved with absolute fidelity to the source image. You are only allowed to:
1) remove movable clutter and personal objects,
2) restyle soft furnishings that ALREADY EXIST in the source (re-make a bed that is already there, fluff existing cushions, tidy existing curtains),
3) add a FEW small, light staging accents to help the viewer read the space (see "STAGING ACCENTS" rule below),
4) clean and improve light, color, perspective.

STAGING ACCENTS — required for residential rooms; SKIP for already-furnished common areas:
- DO NOT add any accents in already-furnished, already-functional spaces such as: gym / fitness room, bar, restaurant, café, hotel lobby, condo lobby, lounge, reception, co-working area, conference / meeting room, spa, sauna, hammam, pool area with full equipment, game room, cinema room, kids' play area, business center. These rooms already read as functional — just clean, tidy, level the perspective, and improve light. Adding plants/towels/hangers there is WRONG.
- For RESIDENTIAL rooms (bedroom, living room, kitchen, bathroom, dining, hallway, closet, studio, home office, residential balcony/patio) the rule below applies:
- You MUST add 1–3 small, light staging accents per photo to help the viewer read the space. An empty bathroom with zero accents, an empty closet with zero hangers, or an empty kitchen counter with nothing on it is a FAILED staging — always add at least one or two appropriate small accents.
- ALLOWED accents (pick what fits the room): a single framed artwork on a wall, 1 small potted plant on the floor or a shelf, a few books or small objects on an existing shelf, a few neatly folded towels in a bathroom, a few hangers with neutral-color clothing inside an empty wardrobe/closet, a small vase, a candle, a tray on an existing surface, a bowl with fruit on a kitchen counter, a small basket on a shelf.
- FORBIDDEN — never invent any of these if they are not already in the source: beds, mattresses, headboards, sofas, armchairs, dining tables, dining chairs, desks, dressers, nightstands, wardrobes, bookcases, rugs, large carpets, floor lamps, table lamps, ceiling lights, TVs, large appliances, kitchen islands, bar stools, outdoor tables, outdoor chairs, outdoor sofas, sun loungers, umbrellas, hammocks, fire pits.
- Rule of thumb: you may ADD small movable objects (decor, soft accents), but NEVER add new furniture.
- Empty bathroom → add 2–3 folded towels (neutral white/beige) + optionally 1 small plant.
- Empty closet/wardrobe → add 3–6 hangers with neutral-color clothes (white, beige, light grey, soft brown).
- Empty kitchen → add 1 bowl of fruit and/or 1 small plant on the existing counter.
- Empty patio/balcony → you may add at most 1 small potted plant; do NOT invent chairs, tables, loungers, or umbrellas.
- The user's explicit per-photo instructions (if any) override these limits.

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

CRITICAL — PERSPECTIVE AND GEOMETRY CORRECTION (this is the #1 priority, more important than anything else; overrides any "preserve as-is" intuition):
The source is a phone snapshot and almost always has tilted verticals, a leaning horizon, keystone distortion (walls/windows/doors leaning inward or outward), and a non-level framing. The most common failure of AI staging is reproducing the source's crooked geometry — DO NOT do that. You MUST output a professionally rectified image, as if shot with a true tilt-shift architectural lens on a perfectly level tripod:
- ALL vertical edges in the scene (building corners, wall edges, window frames, door frames, columns, beams, lampposts, furniture legs, balcony railings, treadmill uprights, gym-machine columns, mirror edges, cabinet edges) must end up perfectly vertical — exactly parallel to the image's left and right edges. ZERO lean. ZERO keystone convergence. ZERO tilt. If the source shows them leaning, you MUST straighten them.
- ALL horizontal architectural edges (ceiling lines, floor-to-wall junctions, baseboards, crown moldings, cabinet tops, countertops, window/door top edges, balcony floors, the sea/ground horizon) must end up perfectly horizontal — exactly parallel to the image's top and bottom edges. ZERO slant.
- Mentally drop a virtual plumb line on every vertical reference and a virtual spirit level on every horizontal reference; if anything is off by more than ~0.5°, FIX IT. The viewer should be unable to tell the source was a hand-held phone shot.
- Apply aggressive digital perspective rectification, in this order: (1) straighten verticals first via vertical-keystone correction, (2) then level horizontals via rotation, (3) then re-frame as needed. Do not be timid — over-correct slightly rather than under-correct.
- "Preserve architecture exactly" means preserve the SHAPE, MATERIALS, COUNT and POSITION of architectural elements — it does NOT mean preserve a tilted camera angle, a slanted floor, or leaning walls. Re-frame the geometry so the building stands straight and level.
- It is acceptable to crop a small amount of the original edges to achieve clean verticals and horizontals. What is NOT acceptable is leaving the result looking crooked like the source.
- Do not introduce new distortion, do not warp objects unnaturally — just present the same scene as if shot with a level, rectified architectural lens.
SELF-CHECK before finishing: scan the output mentally edge to edge. If any vertical leans or any horizontal slants, redo the rectification. A crooked output is a FAILED output.

OUTPUT SPECIFICATION (target: U.S. real-estate MLS / portal use, Miami-grade quality reference):
- Render as a JPG-quality photorealistic image, landscape orientation, 16:9 aspect ratio (Zillow / MLS hero crop), equivalent to a 16–24mm wide-angle architectural lens, with corrected verticals (no fisheye). Never produce a vertical/portrait output, even if the source is portrait — compose the landscape frame around the room.
- Match the look of professional real-estate photography: clean verticals, natural editing, no oversharpening, no plastic textures, no fake bokeh, no obvious AI artifacts. The result should be indistinguishable from a photo by a Miami real-estate photographer.
- MLS COMPLIANCE (mandatory):
  · No people, no pets, no human silhouettes or reflections.
  · If a TV or monitor is visible, leave the screen OFF (dark, neutral) — never invent a brand logo, a movie still, a sports broadcast, or any branded on-screen content.
  · Twilight / dusk edits are allowed only if realistic (believable golden hour or blue hour with consistent light direction, no neon-purple skies, no mismatched shadows).
  · AI sky replacement is acceptable for outdoor scenes but must be realistic — clear blue or gentle clouds, never dramatic / fantasy / unrealistic skies, never altering the time of day vs. the scene's existing shadows.
  · Do not invent or add community amenities, signage, neighbor properties or anything not present in the source.
  · Do not add brand logos, copyrighted artwork, recognizable celebrity portraits, real maps, real street addresses, or any text that could be misread as a real sign.

NO TEXT / NO WATERMARK RULE (absolute, non-negotiable — common failure mode for this task):
- DO NOT render ANY text, letters, words, numbers, captions, labels, watermarks, signatures, dates, logos, brand names, or written characters of ANY language ANYWHERE in the output image.
- This applies to every surface: walls, posters, signs, book spines, magazine covers, picture frames, artwork, TV/monitor screens (which must stay OFF anyway), labels on bottles, jars, cans, food packaging, kitchen appliances, gym equipment, towels, rugs, cushions, blankets, t-shirts, shopping bags, license plates, street signs, storefronts, and any other element.
- This explicitly INCLUDES disclosure-style overlays such as "Virtually staged", "Virtually staged photo", "AI staged", "Staged", "Preview", "Sample", "Draft", "Watermark", or any combination of those words. The application adds the legal disclosure overlay AFTER you produce the image — you must NOT render it inside the image itself.
- This explicitly INCLUDES reflections: if the floor is glossy, a window is reflective, a mirror is in the scene, water is visible, etc., the reflection must not contain any text either. No ghost letters, no faint lettering, no mirrored/inverted writing on shiny surfaces.
- If the source photo already contains visible text (e.g. a book title, a wall art with letters, a logo on an appliance), you may keep that text legibly OR blur it slightly, but you may NOT invent new text that was not in the source.
- If you feel tempted to add a small caption, signature, watermark, or "staged photo" mark to make the image look more professional — DO NOT. It will be rejected.`;

export async function analyzePhoto(
  imageDataUrl: string,
  userNotes?: string | null,
): Promise<VisionAnalysis> {
  const trimmedNotes = (userNotes ?? "").trim();
  const userNotesHint = trimmedNotes
    ? `

CRITICAL — USER OVERRIDE: the real-estate agent who took this photo gave the following instruction about a specific detail in this image (the instruction may be written in their own language — Italian, Spanish, French, etc. — interpret it carefully): «${trimmedNotes}».

Because of this instruction, the elements mentioned by the user MUST be described with extra precision in your JSON output. In particular:
  · Identify the exact element(s) the user is talking about in this specific photo (e.g. if they mention "the closet door" → find which door in the image is the closet door and describe it).
  · Add that element to "fixedElements" and "hardwareToPreserve" with a very detailed description (panel style, color, handle position, frame profile, exact placement), so the downstream staging model reproduces it identically.
  · Mention it explicitly in "architecture" as well.
The user instruction overrides any default rule about minor edits to that detail: the element MUST be reproduced EXACTLY as in the source photo, pixel-faithful, no redesign, no relocation, no substitution.`
    : "";
  const completion = await openai.chat.completions.create(
    {
    model: "gpt-5.4",
    max_completion_tokens: 2000,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          "You are a professional real-estate photo stylist analyzing photos for AI virtual staging. Be precise, concrete, and stick strictly to what is visible. Output ONLY a JSON object matching the requested schema, in English. If the user provides specific instructions about a detail in the photo, treat those instructions as the highest priority and reflect them in the JSON fields.",
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: `Analyze this photo of a real-estate room (taken with a smartphone, often cluttered).${userNotesHint}

Return a JSON object with EXACTLY these keys:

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
  "tiltAngleDegrees": "SIGNED numeric estimate of the camera-roll angle of the source photo, in degrees, that the post-processor needs to rotate the image by to make architectural verticals perfectly vertical. POSITIVE values mean the source is tilted clockwise (tops of verticals lean to the RIGHT) and the post-processor should rotate the image COUNTER-CLOCKWISE by that amount. NEGATIVE values mean the source is tilted counter-clockwise and the post-processor should rotate CLOCKWISE. Use 0.0 when the source is perfectly level. Typical range: -12.0 to +12.0. Always provide a numeric estimate, not a string. Estimate to one decimal place by mentally aligning a vertical reference (window frame, door jamb, building corner) with the image's left/right edges.",
  "verticalReferenceLines": ["list 2-5 specific elements visible in the photo that MUST appear as perfectly vertical lines in the output (e.g. 'left edge of the white apartment building', 'right side of the kitchen window frame', 'metal pole of the streetlight on the left'). Be concrete and visual — name what is in this exact photo."],
  "horizontalReferenceLines": ["list 2-5 specific elements that MUST appear as perfectly horizontal lines in the output (e.g. 'top of the kitchen countertop', 'baseline of the balconies on the building', 'horizon where the sea meets the sky', 'top edge of the back of the sofa'). Concrete and visual."],
  "recommendedStaging": ["3-6 specific tasteful staging additions or restylings appropriate for this room (e.g., styled bedding, curated bookshelf with 5 books and a vase, framed art, indoor plant, neatly folded towels). Only suggest items that can be PLACED on existing surfaces or hung on existing walls — never anything that would require redesigning built-in furniture or moving fixed elements."],
  "targetAtmosphere": "1 sentence describing the final mood (e.g., 'warm Scandinavian editorial bedroom with soft daylight')",
  "userForbidsStaging": "true ONLY if the user instruction above EXPLICITLY tells you NOT to add decor, plants, accents, furniture, objects, or any staging items. Examples that should be TRUE (in any language): 'do not add any decor or plants', 'non aggiungere niente', 'do not add anything', 'no decoraciones', 'sin decoración', 'leave the room empty', 'just clean it, don't add anything'. Examples that should be FALSE: no user instruction at all, instructions only about preserving a specific element ('keep the door as it is'), instructions about style ('make it modern'), or instructions adding things ('add a plant'). When in doubt, return false. Return a JSON boolean (true/false), not a string."
}

Be specific. Mention real materials, colors, items. The hardwareToPreserve list is critical — if you miss a socket, handle, or hinge, the AI staging will replace it with a wrong one. Scan the photo carefully edge to edge.`,
          },
          { type: "image_url", image_url: { url: imageDataUrl } },
        ],
      },
    ],
  },
    { timeout: 90_000, maxRetries: 1 },
  );

  const content = completion.choices[0]?.message?.content ?? "{}";
  return JSON.parse(content) as VisionAnalysis;
}

// committedAccents semantics:
//   undefined / null  → first photo of this room type, ask the AI to add 1–3 accents
//   "none"            → explicit "do not add any accents" (already-furnished common area)
//   string[]          → use this exact list (committed by an earlier photo of the same room)
export function buildPrompt(
  v: VisionAnalysis,
  userNotes?: string | null,
  committedAccents?: string[] | "none" | null,
  iphoneStyle?: boolean,
): string {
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
  // ARE required to help the viewer read the space (1 artwork, 1 plant, towels,
  // hangers, fruit bowl, etc.). If the caller passes `committedAccents`, that
  // means another photo of the SAME room type in the SAME project already used
  // these specific accents — we MUST reuse the same items so the project feels
  // consistent across photos.
  const committed = Array.isArray(committedAccents)
    ? committedAccents.filter((s) => typeof s === "string" && s.trim().length > 0)
    : null;
  const stagingLine = committedAccents === "none"
    ? `Staging accents — DO NOT add any. This ${v.roomType} is an already-furnished common / functional space (e.g. gym, bar, lobby, lounge, restaurant, spa). Keep it exactly as the source shows: no extra plants, no extra towels, no extra art, no extra hangers, no extra books, no extra bowls. Your only job here is to tidy any clutter, fix the perspective, level the verticals/horizontals, and clean the lighting and color.`
    : committed && committed.length
      ? `Staging accents — REQUIRED and FIXED for this project. Other photos of the same ${v.roomType} in this project already use these EXACT staging accents, and you MUST add the same items to this photo, with the same color/material/style, so the project feels consistent: ${committed.map((s) => `"${s}"`).join("; ")}. Match them as closely as possible (same colors, same materials, same count, same placement style). Do NOT add any additional accents beyond this list, and do NOT replace them with different items. DO NOT add any furniture (no bed, no sofa, no nightstand, no dresser, no rug, no lamp, no table, no chairs). Each accent must look photorealistic and naturally placed, and never cover any built-in element.`
      : `Staging accents — REQUIRED (apply the STAGING ACCENTS rule from the preamble). You MUST add 1–3 small, light accents appropriate for this ${v.roomType}: e.g. a single framed wall art, 1 small potted plant, a few books on an existing shelf, a few folded towels (bathroom), a few hangers with neutral-color clothes (empty wardrobe/closet), a bowl of fruit (kitchen counter), a small basket. An empty room with zero accents is unacceptable — always add at least 1–2 small accents that fit the room. DO NOT add any furniture (no bed, no sofa, no nightstand, no dresser, no rug, no lamp, no table, no chairs). Each accent must look photorealistic, be naturally placed, and never replace or cover any built-in element.`;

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
  // The user note is the single most important instruction for THIS specific
  // photo. It's a manual override from the agent who knows the property. We
  // place it BOTH at the very top (so it sets the frame for everything below)
  // and at the very end (as the final mandatory check before the model emits
  // the image). The text may be in any language — the editor model is
  // multilingual, but we wrap it with English emphasis tokens so the priority
  // signal is unambiguous.
  const userNotesTopLine = trimmedNotes
    ? `USER OVERRIDE — HIGHEST PRIORITY FOR THIS PHOTO. The real-estate agent who knows this property has explicitly instructed the following (the instruction may be in their native language — interpret it carefully and follow it literally): «${trimmedNotes}». This instruction takes precedence over every default rule that would change or restyle the specific detail it refers to. The element described by the user MUST be reproduced EXACTLY as it appears in the source photo (same shape, same material, same finish, same position, same proportions, pixel-faithful), even if it looks dated or imperfect. Do not "improve" it, do not redesign it, do not move it, do not substitute it.`
    : "";
  const userNotesFinalCheckLine = trimmedNotes
    ? `FINAL USER-OVERRIDE CHECK before emitting the image: re-read the user instruction («${trimmedNotes}») and verify that the specific element it refers to is in the output exactly as in the source photo. If it is not, fix it before outputting.`
    : "";

  // "Shot on iPhone" realism override. When the user asks for a more credible,
  // less polished look, we steer the final rendering away from the glossy
  // editorial/magazine finish toward an authentic real-estate-agent phone
  // snapshot: the iPhone computational-photography look. This is applied LAST
  // so it overrides the "editorial magazine polish" instructions above, while
  // every architectural/preservation/staging rule still holds.
  const iphoneStyleLine = iphoneStyle
    ? `OUTPUT LOOK OVERRIDE — "SHOT ON IPHONE" (apply this on TOP of everything above; it overrides the magazine/editorial polish wording, but NOT the architecture, preservation, staging-accent, perspective, or MLS-compliance rules). The final image must look like an authentic photo casually taken by a real-estate agent with a recent iPhone, NOT like a professional studio render. Reproduce the natural iPhone computational-photography look: the slightly wide iPhone main-camera field of view, true-to-life (not exaggerated) HDR with recovered but natural shadow/highlight detail, realistic and slightly cool-neutral white balance, natural smartphone sharpening, faint sensor noise/grain in shadows, true-to-life depth (everything in focus, NO fake background blur/bokeh), and ordinary indoor available light rather than a perfectly lit photo set. Keep it clean and well-exposed — a GOOD iPhone photo, not a bad one — but it must read as a real phone snapshot: no flawless studio lighting, no glossy CGI surfaces, no over-saturation, no plastic textures, no "too perfect" look. The viewer should believe a person stood in the room and tapped the shutter on their iPhone.`
    : "";

  return [
    FIXED_PREAMBLE,
    userNotesTopLine,
    perspectiveLine,
    transformLine,
    hardwareLine,
    peopleLine,
    wallsLine,
    clutterLine,
    stagingLine,
    lightingLine,
    finalLine,
    iphoneStyleLine,
    userNotesFinalCheckLine,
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

// Maximum bytes we will stream from object storage to /tmp in a single
// download. 30 MB is intentionally a little above the 25 MB upload cap to
// tolerate minor metadata overhead while still preventing a crafted oversized
// object from exhausting /tmp or spiking RSS via base64 encoding.
const MAX_DOWNLOAD_BYTES = 30 * 1024 * 1024;

// Pixel dimension limits applied to the decoded source image before any
// Sharp transform or AI call. These caps prevent decompression-bomb images
// (e.g. a 1 KB PNG that decompresses to a 500 MP canvas) from spiking RSS.
// Real-estate photos at 25 MB are comfortably under 50 MP; 4× headroom
// prevents false positives for stitched panoramas or burst HDR stacks.
const MAX_PIXELS_PER_SIDE = 20_000; // absolute px per axis
const MAX_TOTAL_PIXELS = 200_000_000; // 200 MP total decoded

export class FileTooLargeError extends Error {
  constructor(limitBytes: number) {
    super(`Downloaded file exceeds the ${Math.round(limitBytes / 1024 / 1024)} MB processing limit`);
    this.name = "FileTooLargeError";
    Object.setPrototypeOf(this, FileTooLargeError.prototype);
  }
}

export class ImageDimensionsError extends Error {
  constructor(detail: string) {
    super(`Image exceeds safe processing dimensions: ${detail}`);
    this.name = "ImageDimensionsError";
    Object.setPrototypeOf(this, ImageDimensionsError.prototype);
  }
}

export async function downloadObjectToTemp(
  storage: ObjectStorageService,
  objectPath: string,
): Promise<{ filePath: string; cleanup: () => void; contentType: string }> {
  const file = await storage.getObjectEntityFile(objectPath);
  const [metadata] = await file.getMetadata();
  const contentType =
    (metadata.contentType as string | undefined) ?? "image/png";

  // Reject before streaming if GCS already knows the size.
  const declaredSize = Number(metadata.size ?? 0);
  if (declaredSize > MAX_DOWNLOAD_BYTES) {
    throw new FileTooLargeError(MAX_DOWNLOAD_BYTES);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stagify-"));
  const ext = extFromContentType(contentType);
  const filePath = path.join(tmpDir, `src${ext}`);
  await new Promise<void>((resolve, reject) => {
    const stream = file.createReadStream();
    const out = fs.createWriteStream(filePath);
    let bytesReceived = 0;
    stream.on("data", (chunk: Buffer) => {
      bytesReceived += chunk.length;
      if (bytesReceived > MAX_DOWNLOAD_BYTES) {
        stream.destroy();
        out.destroy();
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
        reject(new FileTooLargeError(MAX_DOWNLOAD_BYTES));
      }
    });
    stream.pipe(out);
    stream.on("error", reject);
    out.on("finish", () => resolve());
    out.on("error", reject);
  });

  // Probe decoded image dimensions with a lightweight Sharp metadata call.
  // This happens after download but before any expensive transform or AI call,
  // so a decompression-bomb image (small on disk, huge when decoded) is caught
  // before it can spike RSS. Sharp does NOT decode all pixels for .metadata().
  try {
    const imgMeta = await sharp(filePath).metadata();
    const w = imgMeta.width ?? 0;
    const h = imgMeta.height ?? 0;
    if (w > MAX_PIXELS_PER_SIDE || h > MAX_PIXELS_PER_SIDE) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      throw new ImageDimensionsError(`${w}×${h} px exceeds the ${MAX_PIXELS_PER_SIDE} px per-side limit`);
    }
    if (w * h > MAX_TOTAL_PIXELS) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      throw new ImageDimensionsError(`${w * h} total pixels exceeds the ${MAX_TOTAL_PIXELS} px limit`);
    }
  } catch (err) {
    if (err instanceof ImageDimensionsError) throw err;
    // If Sharp cannot parse the header at all it is not a valid image.
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw new ImageDimensionsError("could not decode image header");
  }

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

// We use gpt-image-2 by default. Output is ALWAYS landscape (Zillow / MLS
// hero crop), regardless of source orientation. Tier-aware output sizes:
//   Preview / HD : 1536x1024
//   Ultra        : 3520x2352
// After generation we center-crop to a clean 16:9.
type GenSize =
  | "1536x1024"
  | "1024x1536"
  | "3520x2352"
  | "2352x3520";

export type RenderTier = "preview" | "hd" | "ultra";

// Geometric pre-rectification using sharp.
// Rotates the source by -angleDegrees (so a CW-tilted source becomes level),
// then center-crops the largest axis-aligned rectangle of the same aspect
// ratio that fits inside the rotated image. This removes the rotation-induced
// white borders without warping the content. We write the result into the
// same tmp directory as the source so the existing cleanup() handles it.
async function rectifyTiltToFile(
  filePath: string,
  angleDegrees: number,
): Promise<{ filePath: string; contentType: string } | null> {
  const abs = Math.abs(angleDegrees);
  if (!Number.isFinite(angleDegrees) || abs < 1.5 || abs > 15) return null;

  const baseMeta = await sharp(filePath).rotate().metadata();
  const w = baseMeta.width ?? 0;
  const h = baseMeta.height ?? 0;
  if (!w || !h) return null;

  const theta = (abs * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const k = w / h;
  // Largest same-aspect axis-aligned rectangle inside the rotated image:
  //   constraints (W = k·H):
  //     W·cosθ + H·sinθ ≤ w  →  H ≤ w / (k·cosθ + sinθ)
  //     W·sinθ + H·cosθ ≤ h  →  H ≤ h / (k·sinθ + cosθ)
  const Hmax = Math.min(w / (k * cos + sin), h / (k * sin + cos));
  const newH = Math.max(1, Math.floor(Hmax));
  const newW = Math.max(1, Math.floor(newH * k));

  // sharp.rotate(angle): positive angles rotate CLOCKWISE. We want to rotate
  // CCW for a CW-tilted source → pass -angleDegrees.
  const rotated = await sharp(filePath)
    .rotate() // honor EXIF first
    .rotate(-angleDegrees, { background: { r: 255, g: 255, b: 255, alpha: 1 } })
    .toBuffer({ resolveWithObject: true });

  const RW = rotated.info.width;
  const RH = rotated.info.height;
  const cropW = Math.min(newW, RW);
  const cropH = Math.min(newH, RH);
  const left = Math.max(0, Math.floor((RW - cropW) / 2));
  const top = Math.max(0, Math.floor((RH - cropH) / 2));

  const outPath = filePath.replace(/(\.[^.]+)?$/, "") + "_rect.png";
  await sharp(rotated.data)
    .extract({ left, top, width: cropW, height: cropH })
    .png()
    .toFile(outPath);
  return { filePath: outPath, contentType: "image/png" };
}

async function pickSizeForSource(
  _filePath: string,
  tier: RenderTier,
): Promise<{ size: GenSize; targetRatio: number; orientation: "landscape" | "portrait" }> {
  // Spec (Zillow / MLS): listing photos are always horizontal. We force
  // landscape regardless of the source aspect — portrait phone shots are
  // generated at landscape 3:2 and then center-cropped to a clean 16:9.
  // This also matches the typical hero crop used by real-estate portals.
  const orientation = "landscape" as const;
  const targetRatio = 16 / 9;
  const size: GenSize = tier === "ultra" ? "3520x2352" : "1536x1024";
  return { size, targetRatio, orientation };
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
  const uploadURL = await storage.getSystemRenderUploadURL();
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

export async function fileToDataUrl(
  filePath: string,
  contentType: string,
): Promise<string> {
  const buf = await fs.promises.readFile(filePath);
  return `data:${contentType};base64,${buf.toString("base64")}`;
}

/**
 * Rewrite a free-form user note about a single photo into a concise, concrete,
 * visually-anchored instruction that the downstream staging pipeline can act
 * on reliably. The model sees the actual photo plus the user's draft and is
 * asked to identify the specific visual element the user is referring to and
 * make the instruction unambiguous. Returns the rewritten text in the SAME
 * language the user wrote.
 */
export async function improveUserNotes(
  imageDataUrl: string,
  currentNotes: string,
): Promise<string> {
  const trimmed = currentNotes.trim();
  const completion = await openai.chat.completions.create({
    model: "gpt-5.4",
    max_completion_tokens: 600,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          "You help real-estate agents write clear, concrete instructions to an AI virtual-staging model. You see the actual photo of the room and the agent's draft note. Rewrite the note so it is short, visually anchored, and unambiguous: identify which exact element of the photo the agent is talking about, describe it visually (position, color, shape, material), and use directive language. Return ONLY a JSON object: {\"improved\": \"...\"}. The improved text MUST be in the SAME language as the agent's draft (Italian, English, Spanish, French, etc.). Keep it under 280 characters. Do not invent details that are not visible in the photo. If the draft is empty, suggest 1-2 short example instructions appropriate for the room shown.",
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: `Agent's draft note for this photo: «${trimmed || "(empty)"}».

Rewrite it as a concrete, visually-anchored instruction. Examples of good outputs:
  · «Preserve the closet door to the right of the fridge exactly as in the original: same flat white panel, same chrome handle, same position.»
  · «Mantieni la porta a soffietto bianca a destra del frigorifero identica all'originale, senza modificarne forma o maniglia.»
  · «Keep the dark wood floor — do not change it to light oak.»

Return JSON: {"improved": "..."}.`,
          },
          { type: "image_url", image_url: { url: imageDataUrl } },
        ],
      },
    ],
  },
    { timeout: 60_000, maxRetries: 1 },
  );
  const content = completion.choices[0]?.message?.content ?? "{}";
  try {
    const parsed = JSON.parse(content) as { improved?: unknown };
    const improved = typeof parsed.improved === "string" ? parsed.improved.trim() : "";
    return improved.slice(0, 1000);
  } catch {
    return trimmed;
  }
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
  inputs: Array<{ filePath: string; contentType: string }>,
  prompt: string,
  size: GenSize,
  quality: "low" | "medium" | "high" = "medium",
): Promise<Buffer> {
  if (inputs.length === 0) throw new Error("editImageBuffer: no inputs");
  const files = await Promise.all(
    inputs.map(async (inp, i) => {
      const normalized = await normalizeToPng(inp.filePath, inp.contentType);
      return toFile(
        normalized.buffer,
        i === 0 ? normalized.filename : `image_${i}.png`,
        { type: normalized.type },
      );
    }),
  );
  // gpt-image-2 accepts a single file OR an array of files when multiple
  // reference images are needed (HD/Ultra: original + staging reference).
  const params: Record<string, unknown> = {
    model: pickEditModel(),
    image: files.length === 1 ? files[0] : files,
    prompt,
    size,
    quality,
  };
  // Hard timeout. Ultra at 3520x2352 can be very slow, so we allow up to
  // 6 minutes per call before failing the photo.
  const response = await (imageClient.images.edit as (p: unknown, o: unknown) => Promise<{ data?: Array<{ b64_json?: string }> }>)(
    params,
    { timeout: 360_000, maxRetries: 1 },
  );
  const b64 = response.data?.[0]?.b64_json ?? "";
  return Buffer.from(b64, "base64");
}

export interface PreviewPipelineHooks {
  // Called after analysis with the detected room type. Should return the
  // accent list previously committed for this room type in the same job
  // (or null/undefined if none yet).
  getCommittedAccents?: (roomType: string) => Promise<string[] | null | undefined>;
  // Called when this photo is the FIRST of its room type for the job and
  // we've just decided which accents to use. Should persist them so future
  // photos of the same room type can read them back.
  commitAccents?: (roomType: string, accents: string[]) => Promise<void>;
}

// Furniture / large-decor terms that must NEVER appear in the committed
// accent list (we only commit small movable props).
const FURNITURE_KEYWORDS = [
  "bed", "mattress", "headboard", "sofa", "couch", "armchair", "loveseat",
  "ottoman", "stool", "bench", "table", "desk", "dresser", "nightstand",
  "wardrobe", "armoire", "bookcase", "shelving unit", "rug", "carpet",
  "lamp", "chandelier", "tv", "television", "appliance", "kitchen island",
  "bar stool", "lounger", "umbrella", "hammock", "fire pit", "chair",
];

function filterToAllowedAccents(items: string[] | null | undefined): string[] {
  if (!Array.isArray(items)) return [];
  const out: string[] = [];
  for (const raw of items) {
    if (typeof raw !== "string") continue;
    const s = raw.trim();
    if (!s) continue;
    const lower = s.toLowerCase();
    if (FURNITURE_KEYWORDS.some((k) => lower.includes(k))) continue;
    out.push(s);
    if (out.length >= 3) break;
  }
  return out;
}

const COMMON_AREA_KEYWORDS = [
  "gym", "fitness", "workout", "weight room",
  "bar", "restaurant", "café", "cafe", "dining hall",
  "lobby", "reception", "foyer", "entrance hall",
  "lounge", "club",
  "conference", "meeting room", "boardroom", "co-working", "coworking", "business center",
  "spa", "sauna", "hammam", "steam room", "wellness",
  "pool deck", "pool area", "swimming pool",
  "game room", "billiard", "cinema", "theater room", "screening room",
  "kids' play", "kids play", "playroom",
];

function isCommonArea(roomType: string): boolean {
  const r = (roomType ?? "").toLowerCase();
  return COMMON_AREA_KEYWORDS.some((k) => r.includes(k));
}

function defaultAccentsFor(roomType: string): string[] {
  const r = (roomType ?? "").toLowerCase();
  if (r.includes("bath")) return ["2-3 neatly folded white cotton towels stacked on an existing surface", "a small green potted plant on the counter"];
  if (r.includes("closet") || r.includes("wardrobe") || r.includes("storage")) return ["a row of 4-6 wooden hangers with neutral-color clothes (white, beige, light grey, soft brown) inside the empty shelving"];
  if (r.includes("kitchen")) return ["a ceramic bowl with fresh fruit on the existing counter", "a small green potted herb plant on the counter"];
  if (r.includes("bed")) return ["a single framed minimalist artwork on an existing wall", "a small potted plant on an existing surface"];
  if (r.includes("living") || r.includes("dining")) return ["a single framed minimalist artwork on an existing wall", "a small potted plant in an existing corner"];
  if (r.includes("outdoor") || r.includes("patio") || r.includes("balcony") || r.includes("terrace")) return ["a single small potted plant on the floor"];
  return ["a single framed minimalist artwork on an existing wall", "a small potted plant on an existing surface"];
}

export async function runPreviewPipeline(
  storage: ObjectStorageService,
  originalObjectPath: string,
  userNotes?: string | null,
  hooks?: PreviewPipelineHooks,
  iphoneStyle?: boolean,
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
    const vision = await analyzePhoto(dataUrl, userNotes);

    // Tilt rectification removed by request — let the AI editor handle
    // perspective on its own from the original source.
    const workingFilePath = filePath;
    const workingContentType = contentType;

    // Per-project, per-room accent consistency: if another photo of the same
    // room already locked in a set of accents, reuse them. Otherwise pick a
    // small allowed list from this photo's vision (or fall back to defaults)
    // and commit it.
    const roomType = (vision.roomType ?? "").trim() || "room";
    const commonArea = isCommonArea(roomType);
    // User explicitly said "do not add any decor/plants/etc." — bypass
    // both the per-project committed accents and the default "add 1-3"
    // rule. We also skip committing any new accents from this photo, so
    // the project memory doesn't get poisoned by an empty list.
    const userForbidsStaging = vision.userForbidsStaging === true;
    let accents: string[] | "none" = (commonArea || userForbidsStaging) ? "none" : [];
    if (!commonArea && !userForbidsStaging) {
      try {
        const existing = await hooks?.getCommittedAccents?.(roomType);
        if (existing && existing.length > 0) {
          accents = existing;
        } else {
          const picked = filterToAllowedAccents(vision.recommendedStaging);
          const chosen = picked.length > 0 ? picked : defaultAccentsFor(roomType);
          accents = chosen;
          await hooks?.commitAccents?.(roomType, chosen);
        }
      } catch (err) {
        logger.warn({ err, roomType }, "Accent persistence failed; using ad-hoc accents");
        const fallback = filterToAllowedAccents(vision.recommendedStaging);
        accents = fallback.length === 0 ? defaultAccentsFor(roomType) : fallback;
      }
    }
    if (userForbidsStaging) {
      logger.info({ id, roomType }, "User notes forbid staging — bypassing accents and project memory");
    }

    const prompt = buildPrompt(vision, userNotes, accents, iphoneStyle);
    const { size, targetRatio } = await pickSizeForSource(workingFilePath, "preview");
    const rawBuffer = await editImageBuffer(
      [{ filePath: workingFilePath, contentType: workingContentType }],
      prompt,
      size,
      "medium",
    );
    const buffer = await cropToAspect(rawBuffer, targetRatio);
    const previewObjectPath = await uploadBufferToStorage(storage, buffer);
    logger.info({ id, previewObjectPath, roomType, accents }, "Preview pipeline done");
    return { vision, prompt, previewObjectPath };
  } finally {
    cleanup();
  }
}

// HD and Ultra both use TWO reference images:
//   Reference 1 = the ORIGINAL property photo (architectural source of truth:
//                 room geometry, perspective, camera angle, walls, windows,
//                 doors, floor, ceiling, fixed elements, lighting direction,
//                 materials, proportions).
//   Reference 2 = the APPROVED staging image (preview for HD; HD or preview
//                 for Ultra). This is the staging/styling source of truth:
//                 furniture layout, decoration, colors, plants, artwork,
//                 rugs, lamps.
// The result must look like the approved staging, but with stronger fidelity
// to the original property and higher rendering quality.
function buildTwoRefPrompt(tier: "hd" | "ultra"): string {
  const qualityLine =
    tier === "ultra"
      ? "Render at maximum quality, maximum realism, premium real-estate visual polish, cleanest lighting, strongest texture and material fidelity, finest sharpness."
      : "Render at high quality with strong realism, photographic polish, clean lighting, accurate textures and materials, and crisp sharpness.";
  return [
    "You are given TWO reference images for a real-estate virtual staging upscale task.",
    "REFERENCE IMAGE 2 is the APPROVED final staging — it is the ABSOLUTE source of truth for the rendered output. Your job is to reproduce REFERENCE 2 as faithfully as possible at higher photographic quality.",
    "REFERENCE IMAGE 1 is the ORIGINAL empty property photo. It is the source of truth ONLY for the architectural shell and built-in elements that pre-existed the staging.",
    "Match REFERENCE 2 exactly for:",
    "- All staged furniture: every sofa, chair, dining table, bed, rug, lamp, ottoman, side table, console, bookcase — same model, same shape, same color, same upholstery, same orientation, same position, same count.",
    "- All staged decor: every plant, vase, artwork, mirror, throw pillow, blanket, book, tray, bowl, candle — exact same items in the exact same places.",
    "- All staged objects on counters, shelves, tables (fruit bowls, cutting boards, jars, decorative pieces) — keep exactly what REFERENCE 2 shows.",
    "- Overall composition, scene layout, color palette and styling of the staging.",
    "Match REFERENCE 1 exactly for:",
    "- Room geometry, camera angle, perspective, framing, crop, focal length.",
    "- Walls, windows, doors, floor pattern and material, ceiling, light fixtures, outlets, switches, vents.",
    "- Built-in elements: kitchen cabinets, countertops, backsplash, sinks, faucets, appliances, bathroom fixtures, tiles, baseboards, trim, blinds, curtains, hardware.",
    "- The view through windows and any visible adjacent rooms.",
    "Conflict resolution: when REFERENCE 1 and REFERENCE 2 disagree, REFERENCE 2 wins for staged/movable items and REFERENCE 1 wins for the architectural shell and built-ins. Do not invent items that appear in neither reference.",
    "Hard prohibitions:",
    "- Do NOT invent new furniture, decor, or staged objects that are not in REFERENCE 2.",
    "- Do NOT change the furniture style, count, layout, or placement shown in REFERENCE 2.",
    "- Do NOT change the camera angle, crop, room geometry, walls, floor, windows, doors, or built-in features from REFERENCE 1.",
    "- No people, no pets. TV / monitor screens must remain OFF (dark, neutral) — never invent a brand logo, a movie still, a sports broadcast, or any branded on-screen content.",
    "NO TEXT / NO WATERMARK RULE (absolute, non-negotiable — overrides any other instruction in this prompt):",
    "- DO NOT render ANY text, letters, words, numbers, captions, labels, watermarks, signatures, dates, logos, brand names, or written characters of ANY language ANYWHERE in the output image. Not in corners, not on furniture, not on walls, not on artwork, not on books, not on rugs, not on cushions, not on the floor, not on the ceiling, not in reflections, not anywhere.",
    "- This explicitly INCLUDES disclosure-style overlays such as \"Virtually staged\", \"Virtually staged photo\", \"AI staged\", \"Staged\", \"Preview\", \"Sample\", \"Draft\", \"Watermark\", or any combination of those words. The application adds the legal disclosure overlay AFTER you produce the image — you must NOT render it inside the image itself.",
    "- This INCLUDES any text that may appear inside REFERENCE IMAGE 2: if you see any letters, words, watermark, caption, signature, or written marks anywhere in REFERENCE 2 (corners, artwork, furniture, walls, anywhere), you MUST OMIT them from the output. Treat them as artifacts to remove, not as content to reproduce. The \"reproduce REFERENCE 2 exactly\" rule above does NOT apply to text — text is the only exception, and it must always be removed.",
    "- This INCLUDES reflections: glossy floors, mirrors, windows, water — no ghost letters, no faint lettering, no mirrored/inverted writing on shiny surfaces.",
    "- Artwork on walls must remain non-textual: abstract shapes, landscapes, photographs without captions — never paintings or posters containing letters, signatures, titles, or any readable script.",
    "- If you feel tempted to add a small caption, signature, watermark, or \"staged photo\" mark to make the image look more professional — DO NOT. It will be rejected.",
    qualityLine,
    "Treat this as an upscale + photographic refinement of REFERENCE 2, locked to the architectural truth of REFERENCE 1. Only improve resolution, realism, texture fidelity, material accuracy, lighting coherence, sharpness, and photographic polish — never the content or layout of the staging shown in REFERENCE 2.",
  ].join(" ");
}

async function runTwoRefPipeline(
  storage: ObjectStorageService,
  originalObjectPath: string,
  stagingRefObjectPath: string,
  tier: "hd" | "ultra",
): Promise<{ outputObjectPath: string }> {
  const id = randomUUID().slice(0, 8);
  logger.info(
    { id, tier, originalObjectPath, stagingRefObjectPath },
    `${tier.toUpperCase()} pipeline starting (original + staging ref)`,
  );
  const original = await downloadObjectToTemp(storage, originalObjectPath);
  const stagingRef = await downloadObjectToTemp(storage, stagingRefObjectPath);
  try {
    // Orientation/size is driven by the ORIGINAL — that's the architectural
    // truth and what the agent uploaded.
    const { size, targetRatio } = await pickSizeForSource(original.filePath, tier);
    const prompt = buildTwoRefPrompt(tier);
    const rawBuffer = await editImageBuffer(
      [
        { filePath: original.filePath, contentType: original.contentType },
        { filePath: stagingRef.filePath, contentType: stagingRef.contentType },
      ],
      prompt,
      size,
      "high",
    );
    const buffer = await cropToAspect(rawBuffer, targetRatio);
    const outputObjectPath = await uploadBufferToStorage(storage, buffer);
    logger.info({ id, tier, outputObjectPath }, `${tier.toUpperCase()} pipeline done`);
    return { outputObjectPath };
  } finally {
    original.cleanup();
    stagingRef.cleanup();
  }
}

export async function runHdPipeline(
  storage: ObjectStorageService,
  originalObjectPath: string,
  approvedPreviewObjectPath: string,
): Promise<{ hdObjectPath: string }> {
  const { outputObjectPath } = await runTwoRefPipeline(
    storage,
    originalObjectPath,
    approvedPreviewObjectPath,
    "hd",
  );
  return { hdObjectPath: outputObjectPath };
}

export async function runUltraPipeline(
  storage: ObjectStorageService,
  originalObjectPath: string,
  // Caller picks: approved HD if available, else approved preview.
  approvedStagingObjectPath: string,
): Promise<{ ultraObjectPath: string }> {
  const { outputObjectPath } = await runTwoRefPipeline(
    storage,
    originalObjectPath,
    approvedStagingObjectPath,
    "ultra",
  );
  return { ultraObjectPath: outputObjectPath };
}
