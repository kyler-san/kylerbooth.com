// Booth Family Cellar storage (moved off Claude on 2026-12-12).
// Every route needs the cellar key, sent as the `cellar_key` cookie (set by the
// setup link /cellar/#key=...) or an `x-cellar-key` header. Only its sha256 is here.
//
// GET    /api/cellar                 -> { docs: { "wines/w-1": {...}, ... } }
// PUT    /api/cellar/doc/<col>/<id>  body: JSON object   -> { ok }
// DELETE /api/cellar/doc/<col>/<id>                      -> { ok }
// POST   /api/cellar/photo[?id=..]   body: image bytes   -> { id }
// GET    /api/cellar/photo/<id>                          -> the image
// /api/cellar/claude is the edge function netlify/edge-functions/cellar-claude.js.
import { getStore } from "@netlify/blobs";
import { createHash, randomBytes } from "node:crypto";

const KEY_SHA256 = "571dbff0c15eefdb9f6f68b415594bd09fd2eea59ee370f27f6b55e5e7a1e3b7";
const PATH_RE = /^(wines|bottles|tastings|shopping|todo|vivino|config)\/[A-Za-z0-9_-]{1,80}$/;
const PHOTO_RE = /^[A-Za-z0-9_-]{8,64}$/;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

function keyOf(req) {
  const h = req.headers.get("x-cellar-key");
  if (h) return h;
  const m = (req.headers.get("cookie") || "").match(/(?:^|;\s*)cellar_key=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}
const okKey = (k) => !!k && createHash("sha256").update(k).digest("hex") === KEY_SHA256;

async function listAll(store) {
  const { blobs } = await store.list();
  const docs = {};
  for (let i = 0; i < blobs.length; i += 40) {
    const part = blobs.slice(i, i + 40);
    const vals = await Promise.all(part.map((b) => store.get(b.key, { type: "json" })));
    part.forEach((b, j) => { if (vals[j]) docs[b.key] = vals[j]; });
  }
  return docs;
}

export default async (req) => {
  if (!okKey(keyOf(req))) return json({ error: "forbidden" }, 403);
  const url = new URL(req.url);
  const rest = url.pathname.replace(/^\/api\/cellar\/?/, "");
  const docs = getStore({ name: "cellar", consistency: "strong" });
  const photos = getStore({ name: "cellar-photos", consistency: "strong" });

  if (rest === "" && req.method === "GET") return json({ docs: await listAll(docs) });

  if (rest.startsWith("doc/")) {
    const path = rest.slice(4);
    if (!PATH_RE.test(path)) return json({ error: "bad path" }, 400);
    if (req.method === "DELETE") { await docs.delete(path); return json({ ok: true }); }
    if (req.method === "PUT") {
      const text = await req.text();
      if (text.length > 400000) return json({ error: "too big" }, 413);
      let data;
      try { data = JSON.parse(text); } catch { return json({ error: "bad json" }, 400); }
      if (!data || typeof data !== "object" || Array.isArray(data)) return json({ error: "bad doc" }, 400);
      await docs.setJSON(path, data);
      return json({ ok: true });
    }
  }

  if (rest === "photo" && req.method === "POST") {
    const type = (req.headers.get("content-type") || "").split(";")[0];
    if (!/^image\/(jpeg|png|gif|webp)$/.test(type)) return json({ error: "not an image" }, 400);
    const buf = await req.arrayBuffer();
    if (!buf.byteLength) return json({ error: "empty" }, 400);
    if (buf.byteLength > 5_500_000) return json({ error: "too_large" }, 413);
    const asked = url.searchParams.get("id");
    const id = asked && PHOTO_RE.test(asked) ? asked : "p" + randomBytes(12).toString("hex");
    await photos.set(id, buf, { metadata: { type } });
    return json({ id });
  }

  if (rest.startsWith("photo/") && req.method === "GET") {
    const id = rest.slice(6);
    if (!PHOTO_RE.test(id)) return new Response("not found", { status: 404 });
    const got = await photos.getWithMetadata(id, { type: "arrayBuffer" });
    if (!got) return new Response("not found", { status: 404 });
    return new Response(got.data, {
      headers: { "content-type": got.metadata?.type || "image/jpeg", "cache-control": "private, max-age=31536000, immutable" },
    });
  }

  return json({ error: "not found" }, 404);
};

export const config = { path: ["/api/cellar", "/api/cellar/*"] };
