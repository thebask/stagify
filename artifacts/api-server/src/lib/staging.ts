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
    "OPENAI_API_KEY not set — image edits will use Replit proxy (gpt-image-1 only).",
  );
} else {
  logger.info(
    { model: process.env.STAGIFY_IMAGE_MODEL ?? "gpt-image-1" },
    "Image edits using direct OpenAI API",
  );
}

export interface VisionAnalysis {
  roomType: string;
  architecture: string;
  fixedElements: string[];
  furnitureToKeep: string[];
  clutterToRemove: string[];
  wallsAndFloor: string;
  lightingConditions: string;
  perspectiveIssues: string;
  recommendedStaging: string[];
  targetAtmosphere: string;
}

const FIXED_PREAMBLE = `Make the image look like a real photograph, not like an AI-generated render or a synthetic visualization.

Preserve the original subject, composition, proportions, perspective, camera angle, object placement, and overall visual structure. Do not redesign the scene unless explicitly requested. The goal is to increase realism and tasteful staging, not to change the architecture or layout.

Apply professional photographic realism:
- use physically believable lighting with a clear light direction;
- create natural shadows, contact shadows, ambient occlusion, and soft light falloff;
- avoid flat lighting, fake HDR, excessive contrast, or overly dramatic artificial effects;
- preserve realistic exposure, natural color balance, and believable highlights;
- use realistic materials with subtle micro-imperfections (grain, slight wear, gentle reflections), never plastic, glossy or CGI-perfect surfaces;
- shoot at the equivalent of a 24mm full-frame architectural lens, with corrected verticals, no fisheye distortion, no extreme wide-angle stretching.`;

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
  "architecture": "1-2 sentences describing walls, windows, doors, ceiling, structural elements that MUST be preserved exactly",
  "fixedElements": ["list of immovable elements: windows, doors, radiators, built-in shelves, fireplaces, etc."],
  "furnitureToKeep": ["pieces of furniture clearly belonging to the room that should remain in the same position"],
  "clutterToRemove": ["personal objects, mess, clothing, papers, electronics, cables, toys, hygiene products, anything that adds visual noise"],
  "wallsAndFloor": "describe current wall colors/finish and floor material; note if a feature wall should be neutralized",
  "lightingConditions": "current lighting (harsh flash, dim, mixed, daylight) and what to correct",
  "perspectiveIssues": "any tilted verticals, lens distortion, or framing issues to correct",
  "recommendedStaging": ["3-6 specific tasteful staging additions or restylings appropriate for this room (e.g., styled bedding, curated bookshelf with 5 books and a vase, framed art, indoor plant, neatly folded towels)"],
  "targetAtmosphere": "1 sentence describing the final mood (e.g., 'warm Scandinavian editorial bedroom with soft daylight')"
}

Be specific. Mention real materials, colors, items.`,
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
  const transformLine = `Transform this ${v.roomType} into a clean, high-end editorial interior design photograph, while keeping the architecture (${v.architecture}), the position of fixed elements (${v.fixedElements.join(", ") || "none"}), and the placement of: ${v.furnitureToKeep.join(", ") || "the existing furniture"}, all unchanged.`;

  const peopleLine = `Remove any people from the image completely. Do not replace them with other figures. The room should feel calm, tidy, and ready to be photographed, with no visible occupants.`;

  const wallsLine = `Walls and floor: ${v.wallsAndFloor}. Neutralize aggressive accent walls toward warm white or soft neutral tones if needed; remove all personal decorations, posters, stickers, sticky notes, hooks, cables, and visual personalization from the walls. The walls should feel simple, fresh, neutral and elegant, without becoming flat or artificial.`;

  const clutterLine = v.clutterToRemove.length
    ? `Remove the following clutter and visual noise completely: ${v.clutterToRemove.join(", ")}. Keep the space realistic and lived-in but minimal, calm, and sophisticated. Do not leave faint outlines, ghosts, or shadows of removed items.`
    : `Remove any small clutter or visual noise; keep the space realistic and lived-in but minimal, calm, and sophisticated.`;

  const stagingLine = v.recommendedStaging.length
    ? `Add tasteful staging props, restraint over abundance: ${v.recommendedStaging.join("; ")}. Each prop should look like a real, photographed object, naturally placed, with believable contact shadows. Do not crowd the surfaces; leave generous empty space.`
    : "";

  const lightingLine = `Lighting: ${v.lightingConditions}. Use soft natural daylight with a clear direction, gentle shadows, balanced exposure, and warm but neutral color temperature. Avoid HDR, flat lighting, harsh flash, or oversaturation.`;

  const perspectiveLine = `Perspective: ${v.perspectiveIssues}. Correct and straighten all vertical and horizontal lines so the image feels professionally photographed with an architectural lens.`;

  const finalLine = `Create the following atmosphere: ${v.targetAtmosphere}. The final image must look like a real photograph from an architecture and lifestyle magazine: photorealistic, natural colors, clean composition, soft daylight, premium editorial finish, with subtle real-world imperfections in the materials. Absolutely avoid: AI rendering artifacts, plastic surfaces, melted geometry, distorted text on books or art, extra fingers or limbs, duplicated objects, doubled architecture.`;

  const trimmedNotes = (userNotes ?? "").trim();
  const userNotesLine = trimmedNotes
    ? `User-specified instructions for this photo (high priority — apply these on top of everything above, but never violate the architectural and realism constraints): ${trimmedNotes}`
    : "";

  return [
    FIXED_PREAMBLE,
    transformLine,
    peopleLine,
    wallsLine,
    clutterLine,
    stagingLine,
    lightingLine,
    perspectiveLine,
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
  return process.env.STAGIFY_IMAGE_MODEL ?? "gpt-image-1";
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
    const buffer = await editImageBuffer(
      filePath,
      contentType,
      prompt,
      "1536x1024",
      "low",
    );
    const previewObjectPath = await uploadBufferToStorage(storage, buffer);
    logger.info({ id, previewObjectPath }, "Preview pipeline done");
    return { vision, prompt, previewObjectPath };
  } finally {
    cleanup();
  }
}

export async function runFinalPipeline(
  storage: ObjectStorageService,
  originalObjectPath: string,
  prompt: string,
): Promise<{ finalObjectPath: string }> {
  const id = randomUUID().slice(0, 8);
  logger.info({ id, originalObjectPath }, "Final pipeline starting");
  const { filePath, cleanup, contentType } = await downloadObjectToTemp(
    storage,
    originalObjectPath,
  );
  try {
    const buffer = await editImageBuffer(
      filePath,
      contentType,
      prompt,
      "1536x1024",
      "high",
    );
    const finalObjectPath = await uploadBufferToStorage(storage, buffer);
    logger.info({ id, finalObjectPath }, "Final pipeline done");
    return { finalObjectPath };
  } finally {
    cleanup();
  }
}
