// Claude for the Booth Family Cellar (label reading, sommelier picks, buying ideas).
// An edge function so long answers can stream past the 10 s limit of regular functions.
// GET  /api/cellar/claude                                -> { enabled }
// POST /api/cellar/claude { prompt, images: [{type, data}] } -> streamed plain text
// Needs the cellar key (cookie or x-cellar-key) and ANTHROPIC_API_KEY set in Netlify.
import Anthropic from "@anthropic-ai/sdk";

const KEY_SHA256 = "571dbff0c15eefdb9f6f68b415594bd09fd2eea59ee370f27f6b55e5e7a1e3b7";
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

function keyOf(req) {
  const h = req.headers.get("x-cellar-key");
  if (h) return h;
  const m = (req.headers.get("cookie") || "").match(/(?:^|;\s*)cellar_key=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}
async function okKey(k) {
  if (!k) return false;
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(k));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("") === KEY_SHA256;
}

export default async (req) => {
  if (!(await okKey(keyOf(req)))) return json({ error: "forbidden" }, 403);
  const apiKey = Netlify.env.get("ANTHROPIC_API_KEY");
  if (req.method === "GET") return json({ enabled: !!apiKey });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (!apiKey) return json({ error: "sampling_disabled" }, 503);
  let body;
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  if (!body || typeof body.prompt !== "string") return json({ error: "bad prompt" }, 400);

  const content = [];
  for (const im of (Array.isArray(body.images) ? body.images : []).slice(0, 4)) {
    if (!im || !/^image\/(jpeg|png|gif|webp)$/.test(im.type) || typeof im.data !== "string") continue;
    content.push({ type: "image", source: { type: "base64", media_type: im.type, data: im.data } });
  }
  content.push({ type: "text", text: body.prompt.slice(0, 200000) });

  const client = new Anthropic({ apiKey });
  const stream = client.beta.messages.stream({
    model: "claude-opus-5-5",
    max_tokens: 64000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    messages: [{ role: "user", content }],
  });
  const enc = new TextEncoder();
  const out = new ReadableStream({
    async start(ctrl) {
      stream.on("text", (t) => ctrl.enqueue(enc.encode(t)));
      try {
        const msg = await stream.finalMessage();
        if (msg.stop_reason === "refusal") ctrl.enqueue(enc.encode("\u0000refused"));
      } catch (e) {
        ctrl.enqueue(enc.encode("\u0000" + (e && e.status === 429 ? "rate_limited" : "failed")));
      }
      ctrl.close();
    },
  });
  return new Response(out, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
};

export const config = { path: "/api/cellar/claude" };
