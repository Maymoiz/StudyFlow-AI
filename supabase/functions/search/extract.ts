// ─── DOCUMENT TEXT EXTRACTION + CONTEXT BUILDING ────────────────
// Used by the `search` Edge Function. Kept in its own file so it can be
// tested on its own (deno run / deno test) without the Groq/YouTube code.
//
// PDF  → unpdf (PDF.js build for serverless runtimes) — handles compressed
//        streams, fonts and encodings, which the old regex approach could not.
// DOCX → fflate unzip + read word/document.xml (a .docx is a zip archive).
// RTF  → light control-word stripping.
// else → treated as plain text (txt, md, csv, json).

import { strFromU8, unzipSync } from "npm:fflate@0.8.2"; // @ts-ignore: Supabase Edge Functions resolve npm: imports through Deno
// @ts-ignore: Supabase Edge Functions resolve npm: imports through Deno.
import { extractText, getDocumentProxy } from "npm:unpdf@0.12.1";

/** Hard cap on how much extracted text we keep in memory per file. */
export const MAX_EXTRACT_CHARS = 150_000;
/** Reject uploads larger than this (Edge Functions have limited memory). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Below this many characters we treat the file as "no readable text". */
const MIN_USABLE_CHARS = 30;

export class ExtractError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface Extracted {
  text: string;
  type: "pdf" | "docx" | "rtf" | "text";
  /** Page count (PDF only). */
  pages?: number;
  /** True if the text was cut at MAX_EXTRACT_CHARS. */
  capped: boolean;
}

// ─── helpers ─────────────────────────────────────────────────────
function tidy(s: string): string {
  return s
    .replace(/\u0000/g, "")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, "&");
}

function cap(text: string): { text: string; capped: boolean } {
  return text.length > MAX_EXTRACT_CHARS
    ? { text: text.slice(0, MAX_EXTRACT_CHARS), capped: true }
    : { text, capped: false };
}

// ─── PDF ─────────────────────────────────────────────────────────
async function extractPdf(bytes: Uint8Array): Promise<Extracted> {
  let pageTexts: string[];
  let totalPages: number;
  try {
    // PDF.js can detach the buffer it is given, so hand it a copy.
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const res = await extractText(pdf, { mergePages: false });
    pageTexts = res.text as string[];
    totalPages = res.totalPages;
  } catch (e) {
    const name = (e as { name?: string })?.name || "";
    if (name === "PasswordException") {
      throw new ExtractError(
        "pdf_encrypted",
        "This PDF is password-protected. Remove the password and upload it again.",
      );
    }
    console.error("PDF parse error:", e);
    throw new ExtractError(
      "pdf_corrupt",
      "Couldn't read this PDF — it may be damaged. Try re-exporting it and uploading again.",
    );
  }

  const text = tidy(pageTexts.map((p) => tidy(p)).filter(Boolean).join("\n\n"));
  if (text.length < MIN_USABLE_CHARS) {
    throw new ExtractError(
      "pdf_no_text",
      `No readable text found in this ${totalPages}-page PDF. It's probably a scan or images only — ` +
        "run it through OCR (e.g. Google Drive → Open with Google Docs) or upload a text-based version.",
    );
  }
  const c = cap(text);
  return { text: c.text, type: "pdf", pages: totalPages, capped: c.capped };
}

// ─── DOCX ────────────────────────────────────────────────────────
function extractDocx(bytes: Uint8Array): Extracted {
  let xml: string;
  try {
    const files = unzipSync(bytes, { filter: (f) => f.name === "word/document.xml" });
    const doc = files["word/document.xml"];
    if (!doc) throw new Error("word/document.xml missing");
    xml = strFromU8(doc);
  } catch (e) {
    console.error("DOCX parse error:", e);
    throw new ExtractError(
      "docx_corrupt",
      "Couldn't read this Word file. Make sure it's a .docx (not an old .doc) and not damaged.",
    );
  }

  const paragraphs: string[] = [];
  const pRegex = /<w:p[ >][\s\S]*?<\/w:p>/g;
  let p: RegExpExecArray | null;
  while ((p = pRegex.exec(xml)) !== null) {
    const pXml = p[0]
      .replace(/<w:tab\s*\/>/g, "\t")
      .replace(/<w:br[^>]*\/>/g, "\n");
    let line = "";
    const tRegex = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|(\t|\n)/g;
    let t: RegExpExecArray | null;
    while ((t = tRegex.exec(pXml)) !== null) line += t[1] !== undefined ? t[1] : t[2];
    line = decodeXmlEntities(line).trim();
    if (line) paragraphs.push(line);
  }

  const text = tidy(paragraphs.join("\n"));
  if (text.length < MIN_USABLE_CHARS) {
    throw new ExtractError("docx_no_text", "No readable text found in this Word document.");
  }
  const c = cap(text);
  return { text: c.text, type: "docx", capped: c.capped };
}

// ─── RTF / plain text ────────────────────────────────────────────
/** Remove {\\fonttbl ...}-style groups, including nested braces. */
function stripRtfGroups(raw: string): string {
  const dests = ["fonttbl", "colortbl", "stylesheet", "info", "pict", "header", "footer", "*"];
  let out = "";
  let i = 0;
  while (i < raw.length) {
    if (raw[i] === "{") {
      const m = /^\{\\(\*|[a-z]+)/.exec(raw.slice(i, i + 20));
      if (m && dests.includes(m[1])) {
        let depth = 0;
        while (i < raw.length) {
          if (raw[i] === "\\") i++; // skip escaped char
          else if (raw[i] === "{") depth++;
          else if (raw[i] === "}" && --depth === 0) break;
          i++;
        }
        i++;
        continue;
      }
    }
    out += raw[i++];
  }
  return out;
}

function extractRtf(bytes: Uint8Array): Extracted {
  const raw = stripRtfGroups(new TextDecoder("latin1").decode(bytes));
  const text = tidy(
    raw
      .replace(/\\par[d]?/g, "\n")
      .replace(/\\'([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\[a-zA-Z]+-?\d* ?/g, "")
      .replace(/[{}]/g, ""),
  );
  if (text.length < MIN_USABLE_CHARS) {
    throw new ExtractError("rtf_no_text", "No readable text found in this RTF file.");
  }
  const c = cap(text);
  return { text: c.text, type: "rtf", capped: c.capped };
}

function extractPlain(bytes: Uint8Array): Extracted {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder("latin1").decode(bytes);
  }
  text = tidy(text);
  if (text.length < MIN_USABLE_CHARS) {
    throw new ExtractError("text_empty", "This file doesn't contain enough readable text.");
  }
  // A binary file mislabelled as text: lots of replacement/control characters.
  const junk = (text.match(/[\uFFFD\u0001-\u0008\u000E-\u001F]/g) || []).length;
  if (junk / text.length > 0.1) {
    throw new ExtractError(
      "unsupported_type",
      "This doesn't look like a text-based file. Upload a PDF, .docx, .txt or .md.",
    );
  }
  const c = cap(text);
  return { text: c.text, type: "text", capped: c.capped };
}

// ─── entry point ─────────────────────────────────────────────────
export async function extractFileText(file: File): Promise<Extracted> {
  if (file.size > MAX_FILE_BYTES) {
    throw new ExtractError(
      "too_large",
      `This file is ${(file.size / 1048576).toFixed(1)} MB — the limit is ${MAX_FILE_BYTES / 1048576} MB.`,
    );
  }
  const name = file.name.toLowerCase();
  const mime = file.type || "";
  const bytes = new Uint8Array(await file.arrayBuffer());

  if (mime === "application/pdf" || name.endsWith(".pdf") || startsWith(bytes, "%PDF-")) {
    return await extractPdf(bytes);
  }
  if (name.endsWith(".docx") || mime.includes("wordprocessingml")) {
    return extractDocx(bytes);
  }
  if (name.endsWith(".doc") || mime === "application/msword") {
    throw new ExtractError(
      "legacy_doc",
      "Old .doc files aren't supported. Save it as .docx or PDF and upload again.",
    );
  }
  if (name.endsWith(".rtf") || mime === "application/rtf" || mime === "text/rtf") {
    return extractRtf(bytes);
  }
  return extractPlain(bytes);
}

function startsWith(bytes: Uint8Array, prefix: string): boolean {
  for (let i = 0; i < prefix.length; i++) if (bytes[i] !== prefix.charCodeAt(i)) return false;
  return true;
}

// ─── CONTEXT BUILDING (long documents) ───────────────────────────
// The model can only take a limited amount of text per call (and Groq's
// free tier has tight per-minute token limits). Instead of always sending
// the first N characters, pick excerpts that represent the WHOLE document,
// or the parts most relevant to the user's question.

export interface BuiltContext {
  text: string;
  totalChars: number;
  usedChars: number;
  /** full = everything fit; spread = sampled across the document; query = chosen by relevance to the question */
  mode: "full" | "spread" | "query";
}

const STOPWORDS = new Set(
  ("about above after again against because before being below between could does doing down during each " +
    "from further have having here into just more most other over same should some such than that their " +
    "them then there these they this those through under until very what when where which while with " +
    "would your explain describe please tell give make notes summary summarize document file pdf").split(" "),
);

function keywords(query: string): string[] {
  return Array.from(
    new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 3 && !STOPWORDS.has(w)),
    ),
  );
}

/** Split into ~targetSize chunks, breaking on paragraph/sentence boundaries. */
function chunkText(text: string, targetSize = 1200): string[] {
  const pieces = text.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim());
  const chunks: string[] = [];
  let cur = "";
  for (const piece of pieces) {
    if (cur && cur.length + piece.length + 1 > targetSize) {
      chunks.push(cur);
      cur = piece;
    } else {
      cur = cur ? cur + " " + piece : piece;
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

export function buildContext(text: string, query: string, maxChars: number): BuiltContext {
  const totalChars = text.length;
  if (totalChars <= maxChars) {
    return { text, totalChars, usedChars: totalChars, mode: "full" };
  }

  // 1) Question-driven: larger chunks (coherent passages) ranked by keyword hits.
  const kws = keywords(query);
  if (kws.length > 0) {
    const chunks = chunkText(text, 1200);
    const scored = chunks
      .map((c, i) => {
        const lc = c.toLowerCase();
        let score = 0;
        for (const k of kws) score += Math.min(lc.split(k).length - 1, 5);
        return { i, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    if (scored.length > 0) {
      const budget = Math.max(2, Math.floor(maxChars / 1250));
      const selected = new Set<number>([0]); // keep the opening (title/intro)
      for (const s of scored) {
        if (selected.size >= budget) break;
        selected.add(s.i);
      }
      return assemble(chunks, selected, maxChars, totalChars, "query");
    }
  }

  // 2) No question (or no match): many small excerpts spread evenly, so
  //    notes/quizzes represent the whole document instead of just page 1-3.
  const chunks = chunkText(text, 700);
  const budget = Math.max(2, Math.floor(maxChars / 720));
  const selected = new Set<number>([0]);
  const slots = Math.min(budget, chunks.length) - 1;
  for (let k = 0; k < slots; k++) {
    selected.add(Math.min(chunks.length - 1, Math.floor(((k + 0.5) * chunks.length) / slots)));
  }
  return assemble(chunks, selected, maxChars, totalChars, "spread");
}

function assemble(
  chunks: string[],
  selected: Set<number>,
  maxChars: number,
  totalChars: number,
  mode: BuiltContext["mode"],
): BuiltContext {
  const ordered = Array.from(selected).sort((a, b) => a - b);
  let out = "";
  let prev = -1;
  for (const i of ordered) {
    if (out && out.length + chunks[i].length > maxChars) break;
    out += (prev !== -1 && i !== prev + 1 ? "\n[…]\n" : "\n") + chunks[i];
    prev = i;
  }
  out = out.trim();
  return { text: out, totalChars, usedChars: out.length, mode };
}