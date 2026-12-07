import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { AuthError, requireVerifiedUid } from "../_shared/auth.ts";
import { buildContext, ExtractError, extractFileText } from "./extract.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const GROQ_API_KEY = Deno.env.get("GROQ_API_KEY");
const YOUTUBE_API_KEY = Deno.env.get("YOUTUBE_API_KEY");
const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";

const TEXT_MODEL = "openai/gpt-oss-120b";
const LIGHT_MODEL = "openai/gpt-oss-20b";

interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

function sanitizeHistory(raw: unknown): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(-6)
    .filter((item): item is { role?: unknown; content: string } =>
      Boolean(item && typeof item === "object" && typeof (item as { content?: unknown }).content === "string")
    )
    .map((item) => ({
      role: item.role === "assistant" ? "assistant" : "user",
      content: item.content.slice(0, 500),
    }));
}

async function callAI(
  prompt: string,
  systemPrompt?: string,
  jsonMode = false,
  model: string = TEXT_MODEL,
  maxTokens: number = 2048,
  timeoutMs: number = 35_000,
): Promise<{ text: string; truncated: boolean }> {
  if (!GROQ_API_KEY) {
    throw new Error("AI service is not configured.");
  }

  const messages: { role: "system" | "user"; content: string }[] = [];
  if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
  messages.push({ role: "user", content: prompt });

  const body: Record<string, unknown> = {
    model,
    messages,
    max_tokens: maxTokens,
    temperature: 0.7,
  };
  if (jsonMode) body.response_format = { type: "json_object" };
  if (model.startsWith("openai/gpt-oss")) body.reasoning_effort = "low";

  const res = await fetch(GROQ_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${GROQ_API_KEY}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    console.error("Groq AI error:", res.status, JSON.stringify(data));
    throw new Error(res.status === 429 ? "Rate limit reached. Please wait a moment and try again." : "AI generation failed.");
  }

  const choice = data?.choices?.[0];
  let content = typeof choice?.message?.content === "string" ? choice.message.content.trim() : "";
  const truncated = choice?.finish_reason === "length";

  if (jsonMode) {
    const jsonMatch =
      content.match(/```(?:json)?\s*([\s\S]*?)```/) ||
      content.match(/(\{[\s\S]*\})/) ||
      content.match(/(\[[\s\S]*\])/);
    if (jsonMatch) content = (jsonMatch[1] || jsonMatch[0]).trim();
  }

  return { text: content, truncated };
}

async function webSearchGroq(
  query: string,
): Promise<{ summary: string; sources: unknown[]; grounded: boolean }> {
  if (!GROQ_API_KEY) {
    return { summary: "", sources: [], grounded: false };
  }

  try {
    const res = await fetch(GROQ_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: LIGHT_MODEL,
        messages: [{ role: "user", content: `Find current facts on: ${query}` }],
        tools: [{ type: "browser_search" }],
        tool_choice: "required",
        reasoning_effort: "low",
        max_completion_tokens: 1024,
      }),
      signal: AbortSignal.timeout(25_000),
    });

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      console.error("Groq browser search error:", res.status, JSON.stringify(data));
      return { summary: "", sources: [], grounded: false };
    }

    const choice = data?.choices?.[0];
    const summary = typeof choice?.message?.content === "string" ? choice.message.content.trim() : "";
    const sources = Array.isArray(choice?.message?.executed_tools?.[0]?.search_results)
      ? choice.message.executed_tools[0].search_results
      : [];

    if (!summary) {
      return { summary: "", sources: [], grounded: false };
    }

    return { summary, sources, grounded: true };
  } catch (err) {
    console.error("Groq browser search failed:", err);
    return { summary: "", sources: [], grounded: false };
  }
}

async function searchYouTube(query: string) {
  if (!YOUTUBE_API_KEY) return [];
  try {
    const encoded = encodeURIComponent(query.replace(/,/g, " ").trim());
    const url = `https://www.googleapis.com/youtube/v3/search?key=${YOUTUBE_API_KEY}&q=${encoded}&part=snippet&maxResults=6&type=video&videoEmbeddable=true`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return [];
    const data = await res.json().catch(() => null);
    return Array.isArray(data?.items) ? data.items : [];
  } catch (err) {
    console.error("YouTube search failed:", err);
    return [];
  }
}

const DOC_CONTEXT_CHARS = 10000;
const FLASHCARD_CONTEXT_CHARS = 6000;
const SEARCH_CONTEXT_CHARS = 3000;

const QUIZ_SCHEMA = `
Return a JSON object with EXACTLY this shape — no extra text, no markdown:
{
  "overview": "1-2 sentence overview (documents only, otherwise empty string)",
  "explanation": "2-4 paragraphs separated by \\n\\n",
  "summary": "One concise paragraph",
  "keyNotes": ["point 1", "point 2", "point 3", "point 4", "point 5"],
  "quiz": [
    {
      "question": "Question?",
      "options": { "A": "option", "B": "option", "C": "option", "D": "option" },
      "correctAnswer": "B",
      "explanation": "Why this is correct"
    }
  ]
}
Include 5-7 keyNotes and exactly 5 quiz questions.`;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    let uid: string;
    try {
      uid = await requireVerifiedUid(req);
    } catch {
      return json({ error: "Please sign in again." }, 401);
    }

    let query = "";
    let fileText = "";
    let fileName = "";
    let pageCount: number | null = null;
    let mode = "search";
    let history: ChatTurn[] = [];

    const contentType = req.headers.get("content-type") || "";

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      query = typeof formData.get("query") === "string" ? (formData.get("query") as string) : "";
      mode = typeof formData.get("mode") === "string" ? (formData.get("mode") as string) : "search";
      const rawHistory = formData.get("history");
      if (typeof rawHistory === "string") {
        try {
          history = sanitizeHistory(JSON.parse(rawHistory));
        } catch {
          history = [];
        }
      }
      const file = formData.get("file");
      if (file instanceof File) {
        fileName = file.name;
        try {
          const extracted = await extractFileText(file);
          fileText = extracted.text;
          pageCount = extracted.pages ?? null;
        } catch (e) {
          if (e instanceof ExtractError) {
            return json({ error: e.message, code: e.code }, 400);
          }
          throw e;
        }
      }
    } else {
      const body = await req.json().catch(() => null);
      if (!body || typeof body !== "object") {
        return json({ error: "Invalid request body." }, 400);
      }
      query = typeof body.query === "string" ? body.query : "";
      fileText = typeof body.fileText === "string" ? body.fileText : "";
      mode = typeof body.mode === "string" ? body.mode : "search";
      history = sanitizeHistory(body.history);
    }

    if (query.length > 2000) {
      return json({ error: "Question is too long." }, 400);
    }

    if (!query.trim() && !fileText.trim()) {
      return json({ error: "Please provide a question or upload a file." }, 400);
    }

    if (mode === "chat") {
      const historyBlock = history.length > 0
        ? `\nRecent conversation:\n${history.map((h) => `${h.role === "assistant" ? "Tutor" : "Student"}: ${h.content}`).join("\n")}`
        : "";
      const docBlock = fileText.trim()
        ? `\nReference notes excerpt:\n${buildContext(fileText, query, SEARCH_CONTEXT_CHARS).text}`
        : "";
      const { text } = await callAI(
        `${query.trim()}${docBlock}${historyBlock}`,
        "You are a concise, helpful study tutor. Answer clearly in plain text without generating quizzes or video lists.",
        false,
        LIGHT_MODEL,
        900,
        25_000,
      );
      return json({ reply: text, mode: "chat", uid });
    }

    if (mode === "studyplan") {
      const systemPrompt = `You are an expert academic coach. Create detailed realistic study plans. Respond with valid JSON only.`;
      const planPrompt = `Create a study plan for: ${query}

Return this exact JSON structure:
{
  "title": "Study plan title",
  "summary": "2-3 sentence overview",
  "totalDays": 7,
  "hoursPerDay": 3,
  "days": [
    {
      "day": 1,
      "date": "Day 1",
      "theme": "Theme",
      "tasks": [
        { "time": "09:00-10:30", "activity": "Activity", "type": "study", "subject": "Subject", "notes": "Tip" }
      ],
      "dailyGoal": "What to achieve today"
    }
  ],
  "weeklyMilestones": ["Milestone 1"],
  "tips": ["Tip 1"],
  "resources": ["Resource 1"]
}`;
      const { text: raw } = await callAI(planPrompt, systemPrompt, true, TEXT_MODEL, 3500, 45_000);
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (e) {
        console.error("Study plan parse error:", e, raw.slice(0, 300));
        return json({ error: "Failed to generate study plan. Please try again." }, 500);
      }
      return json({ ...parsed, mode: "studyplan" });
    }

    if (mode === "flashcard") {
      const systemPrompt = `You are a flashcard generator. Return ONLY a valid JSON array. No markdown. Format: [{"front": "question", "back": "answer"}]`;
      const { text: answer } = await callAI(
        query + (fileText ? `\n\nContext:\n${buildContext(fileText, query, FLASHCARD_CONTEXT_CHARS).text}` : ""),
        systemPrompt,
        false,
        TEXT_MODEL,
        4096,
        40_000,
      );
      return json({ answer, videos: [], mode: "flashcard" });
    }

    if (mode === "pdf" || (fileText && !query.trim())) {
      const systemPrompt = `You are an expert study assistant. Generate study materials from documents. ${QUIZ_SCHEMA}`;
      const userNote = query.trim() ? `\nUser question: "${query.trim()}" — address this in the explanation.` : "";
      const ctx = buildContext(fileText, query, DOC_CONTEXT_CHARS);
      const coverageNote = ctx.mode === "full"
        ? ""
        : ctx.mode === "query"
        ? `\n(This is a long document${pageCount ? ` of ${pageCount} pages` : ""}. Below are the sections most relevant to the user's question; "[…]" marks skipped text.)\n`
        : `\n(This is a long document${pageCount ? ` of ${pageCount} pages` : ""}. Below are excerpts sampled from across the WHOLE document; "[…]" marks skipped text. Cover the document's main themes broadly, not just the opening.)\n`;
      const aiPrompt = `Document: "${fileName}"${coverageNote}\nContent:\n${ctx.text}\n${userNote}\n\nGenerate the JSON response now.`;

      const { text: raw } = await callAI(aiPrompt, systemPrompt, true, TEXT_MODEL, 2048, 45_000);
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (e) {
        console.error("Document parse error:", e, raw.slice(0, 300));
        return json({ error: "Failed to generate study materials. Please try again." }, 500);
      }

      let videos: unknown[] = [];
      try {
        const { text: keywords } = await callAI(
          `3-5 YouTube search keywords only for: ${ctx.text.slice(0, 300)}`,
          undefined,
          false,
          LIGHT_MODEL,
          200,
          15_000,
        );
        videos = await searchYouTube(keywords.trim() || fileName || "study guide");
      } catch (err) {
        console.error("Document video lookup skipped:", err);
      }

      return json({
        ...parsed,
        videos,
        mode: "pdf",
        fileName,
        extractedLength: ctx.totalChars,
        usedLength: ctx.usedChars,
        pages: pageCount,
        coverage: ctx.mode,
        userQuery: query.trim() || null,
      });
    }

    const searchContext = history.length > 0
      ? `Context: ${history.slice(-4).map((h) => h.content).join(" | ")}\n\nFollow-up question: ${query}`
      : query;
    const { summary: webSummary, sources, grounded } = await webSearchGroq(searchContext);

    const systemPrompt = `You are a helpful study tutor. ${QUIZ_SCHEMA}`;
    const groundingBlock = webSummary
      ? `\n\nCurrent web search findings (use these to keep facts accurate and up to date):\n${webSummary}`
      : "\n\nNote: Live web search was unavailable for this request; rely on established knowledge without fabricating current updates.";

    const historyBlock = history.length > 0
      ? `\n\nConversation so far (most recent last) — use this to understand what "it", "that", or a short follow-up question refers to:\n${history
          .map((h) => `${h.role === "assistant" ? "Tutor" : "Student"}: ${h.content}`)
          .join("\n")}`
      : "";

    const aiPrompt = `Topic/question: "${query}"${fileText ? `\nContext: ${buildContext(fileText, query, SEARCH_CONTEXT_CHARS).text}` : ""}${historyBlock}${groundingBlock}\n\nGenerate the JSON study response, addressing the topic/question above in light of the conversation so far. Set "overview" to empty string.`;

    const { text: raw } = await callAI(aiPrompt, systemPrompt, true, TEXT_MODEL, 2048, 45_000);
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      console.error("Search parse error:", e, raw.slice(0, 300));
      return json({ error: "Failed to generate a response. Please try again." }, 500);
    }

    let videos: unknown[] = [];
    try {
      const { text: keywords } = await callAI(
        `YouTube keywords for: "${query}". Return keywords only.`,
        undefined,
        false,
        LIGHT_MODEL,
        200,
        15_000,
      );
      videos = await searchYouTube(keywords.trim() || query);
    } catch (err) {
      console.error("Search video lookup skipped:", err);
    }

    return json({ ...parsed, videos, sources, grounded, mode: "search" });
  } catch (err) {
    if (err instanceof AuthError) {
      return json({ error: "Please sign in again." }, 401);
    }
    console.error("Function error:", err);
    return json({ error: "Something went wrong while processing your request." }, 500);
  }
});