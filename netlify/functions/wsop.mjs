// Wook Series of Poker: live tournament state.
// GET  /api/wsop                 -> { state, now }   public (TV board, phones)
// POST /api/wsop {key, state}    -> { ok, now, updatedAt }   host only (same host key as /api/games)
// `now` is server time so every screen runs the blind clock off the same clock.
import { getStore } from "@netlify/blobs";
import { createHash } from "node:crypto";

const HOST_KEY_SHA256 = "c721cd24aef3e465d5f65ff032dbdb922c1712712c8433fbf82b302bc056ba1e";
const okKey = (k) =>
  typeof k === "string" && createHash("sha256").update(k).digest("hex") === HOST_KEY_SHA256;
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export default async (req) => {
  const store = getStore({ name: "wsop", consistency: "strong" });

  if (req.method === "GET") {
    const state = (await store.get("state", { type: "json" })) || null;
    return json({ state, now: Date.now() });
  }

  if (req.method === "POST") {
    let body;
    try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
    if (!okKey(body.key)) return json({ error: "forbidden" }, 403);
    const state = body.state;
    if (!state || typeof state !== "object" || Array.isArray(state)) return json({ error: "bad state" }, 400);
    if (JSON.stringify(state).length > 150000) return json({ error: "too big" }, 413);
    state.updatedAt = Date.now();
    await store.setJSON("state", state);
    return json({ ok: true, now: state.updatedAt, updatedAt: state.updatedAt });
  }

  return json({ error: "method not allowed" }, 405);
};

export const config = { path: "/api/wsop" };
