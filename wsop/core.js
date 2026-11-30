/* Wook Series of Poker: shared logic for the public page, TV board and host controller. */
(function () {
  const W = (window.W = {});

  W.EVENT = { date: "2026-12-18", start: "2026-12-18T18:00" };
  W.ROSTER = ["Chris C.", "David F.", "David S.", "Jake Dav.", "Jake Dun.", "Jon D.", "KB",
    "Matt W.", "Nick G.", "Ricky A.", "Taylor N.", "Tommy B.", "Tyler V."];

  // Tournament chips: the cash-game colors (red $0.25, white $0.50, black $1, green $5) scaled x100.
  // Blue's cash value was never set; at the tournament it's the 1,000.
  W.CHIPS = [
    { name: "Red", v: 25, c: "#d42a3c", e: "#fff1d6" },
    { name: "White", v: 50, c: "#f3ede0", e: "#d42a3c" },
    { name: "Black", v: 100, c: "#17131f", e: "#fff1d6" },
    { name: "Green", v: 500, c: "#1f9a52", e: "#fff1d6" },
    { name: "Blue", v: 1000, c: "#2563eb", e: "#fff1d6" },
  ];

  // Blinds up every 30 minutes (levelMin), a break every 4 levels (every 2 hours), small steps early.
  W.DEFAULT_LEVELS = [
    "25/25", "25/50", "50/100", "75/150", "break 15",
    "100/200", "150/300", "200/400", "300/600", "break 10",
    "400/800", "500/1000", "600/1200", "800/1600", "break 10",
    "1000/2000", "1500/3000", "2000/4000", "3000/6000", "4000/8000", "5000/10000",
  ].join("\n");
  // Earlier structures; a host phone still holding one of them gets upgraded before the game starts.
  W.PREV_LEVELS = [
    "25/25 30", "25/50 30", "50/100 30", "75/150 30", "break 15",
    "100/200", "150/300", "200/400", "300/600", "break 10",
    "400/800", "500/1000", "600/1200", "800/1600", "break 10",
    "1000/2000", "1500/3000", "2000/4000", "3000/6000", "4000/8000", "5000/10000",
  ].join("\n");
  W.OLD_LEVELS = [
    "25/50", "50/100", "75/150", "100/200", "break 10",
    "150/300", "200/400", "300/600", "400/800", "break 10",
    "500/1000", "600/1200", "800/1600", "1000/2000", "break 10",
    "1500/3000", "2000/4000", "3000/6000", "4000/8000", "5000/10000", "6000/12000",
  ].join("\n");

  W.fresh = () => ({
    v: 1, rev: 0, date: W.EVENT.date, started: false,
    buyin: 25, rebuyCost: 25, stack: 10000, rebuyStack: 10000,
    levelMin: 30, rebuyThru: 4, houseCut: 0, payoutPct: "", tables: 2,
    levelsText: W.DEFAULT_LEVELS,
    clock: { running: false, idx: 0, left: null, endsAt: null },
    players: [], out: [], ko: [], feed: null, seq: 0,
  });

  /* ---------- formatting ---------- */
  W.esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  W.money = (n) => "$" + Math.round(n).toLocaleString("en-US");
  W.num = (n) => Math.round(n).toLocaleString("en-US");
  W.short = (n) => (n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + "M" : n >= 1e4 ? Math.round(n / 1e3) + "k" : n >= 1000 ? (n / 1e3).toFixed(n % 1000 ? 1 : 0) + "k" : String(n));
  W.ord = (n) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
  W.clockText = (ms) => {
    const t = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0");
  };
  W.timeText = (ms) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(" ", "").toLowerCase();
  W.localDate = (s) => { const [a, b] = s.split("T"), [y, m, d] = a.split("-").map(Number), [h, mi] = (b || "0:0").split(":").map(Number); return new Date(y, m - 1, d, h, mi); };
  W.blinds = (L) => (L.type === "break" ? "Break" : W.num(L.sb) + " / " + W.num(L.bb) + (L.ante ? " (ante " + W.num(L.ante) + ")" : ""));

  /* ---------- blind structure + clock ---------- */
  W.levels = (s) => {
    const out = []; let n = 0;
    for (const raw of String(s.levelsText || "").split(/\n|,/)) {
      const line = raw.trim().toLowerCase(); if (!line) continue;
      const br = line.match(/^break\s*(\d+)?/);
      if (br) { out.push({ type: "break", min: +(br[1] || 10) }); continue; }
      const m = line.match(/^(\d+)\s*\/\s*(\d+)(?:\s*\/\s*(\d+))?(?:\s+(\d+))?/);
      if (m) out.push({ type: "level", n: ++n, sb: +m[1], bb: +m[2], ante: m[3] ? +m[3] : 0, min: +(m[4] || s.levelMin || 20) });
    }
    return out.length ? out : [{ type: "level", n: 1, sb: 25, bb: 50, ante: 0, min: s.levelMin || 20 }];
  };

  // Where the clock is at server time `now`. Levels roll forward on their own while it runs.
  W.clock = (s, now) => {
    const L = W.levels(s), c = s.clock || {};
    let idx = Math.min(Math.max(0, c.idx | 0), L.length - 1);
    const dur = (i) => L[i].min * 60000;
    let left = c.left == null ? dur(idx) : c.left, endsAt = null;
    if (c.running && c.endsAt) {
      let e = c.endsAt;
      while (now >= e && idx < L.length - 1) { idx++; e += dur(idx); }
      left = Math.max(0, e - now); endsAt = e;
    }
    const cur = L[idx];
    const next = L.slice(idx + 1).find((x) => x.type === "level") || null;
    const nextBreakIdx = L.findIndex((x, i) => i > idx && x.type === "break");
    let toBreak = null;
    if (nextBreakIdx > -1) { toBreak = left; for (let i = idx + 1; i < nextBreakIdx; i++) toBreak += dur(i); }
    const thruIdx = s.rebuyThru > 0 ? L.findIndex((x) => x.type === "level" && x.n === +s.rebuyThru) : -1;
    const rebuysOpen = !(s.rebuyThru > 0) || thruIdx === -1 || idx <= thruIdx;
    const lastLevel = cur.type === "level" ? cur : [...L.slice(0, idx)].reverse().find((x) => x.type === "level") || L[0];
    return { L, idx, cur, next, left, endsAt, running: !!c.running, toBreak, rebuysOpen, thruIdx, levelNo: lastLevel.n, dur };
  };

  // Projected start time of every level (set times). Starts at the event start until the clock runs.
  W.setTimes = (s, now) => {
    const k = W.clock(s, now), L = k.L;
    const times = new Array(L.length);
    if (s.started) {
      let t = now + k.left;
      times[k.idx] = now - (k.dur(k.idx) - k.left); // when the current level started
      for (let i = k.idx + 1; i < L.length; i++) { times[i] = t; t += k.dur(i); }
      for (let i = k.idx - 1; i >= 0; i--) times[i] = times[i + 1] - k.dur(i);
    } else {
      let t = Math.max(W.localDate(W.EVENT.start).getTime(), now);
      for (let i = 0; i < L.length; i++) { times[i] = t; t += k.dur(i); }
    }
    return { k, times };
  };

  /* ---------- money ---------- */
  W.rebuys = (s) => s.players.reduce((t, p) => t + (p.rebuys || 0), 0);
  W.pool = (s) => {
    const entries = s.players.length, rebuys = W.rebuys(s);
    const gross = entries * s.buyin + rebuys * s.rebuyCost;
    return { entries, rebuys, gross, net: Math.max(0, gross - (s.houseCut || 0)) };
  };
  // Payouts for a field of `field` players (defaults to the registered field).
  // Default: winner takes all, second place gets their money back (buy-in plus their own rebuys).
  // A custom payout % set on the host page overrides that: lower places round down to $5, first takes the remainder.
  W.payouts = (s, field) => {
    const { net, entries } = W.pool(s), n = field || entries;
    const pcts = String(s.payoutPct || "").split(/[\/,\s]+/).map(Number).filter((x) => x > 0).slice(0, n || undefined);
    if (!pcts.length) {
      if (n < 2) return [{ place: 1, pct: 100, amt: net }];
      const done = s.players.length > 1 && W.alive(s).length === 1;
      const ru = done ? s.players.find((p) => p.name === s.out[s.out.length - 1]) : null;
      const back = Math.min(net, s.buyin + (ru ? (ru.rebuys || 0) * s.rebuyCost : 0));
      const pct = (a) => (net ? Math.round((a / net) * 100) : 0);
      return [{ place: 1, pct: pct(net - back), amt: net - back }, { place: 2, pct: pct(back), amt: back }];
    }
    const sum = pcts.reduce((a, b) => a + b, 0) || 1, unit = net >= 100 ? 5 : 1;
    const amts = pcts.map((p) => Math.floor((net * p) / sum / unit) * unit);
    amts[0] = Math.round(net - amts.slice(1).reduce((a, b) => a + b, 0));
    return pcts.map((p, i) => ({ place: i + 1, pct: Math.round((p / sum) * 100), amt: amts[i] }));
  };

  /* ---------- players ---------- */
  W.alive = (s) => s.players.filter((p) => !s.out.includes(p.name));
  W.place = (s, name) => { const i = s.out.indexOf(name); return i < 0 ? null : s.players.length - i; };
  W.totalChips = (s) => s.players.length * s.stack + W.rebuys(s) * s.rebuyStack;
  W.standings = (s) => {
    const alive = W.alive(s).slice().sort((a, b) => a.name.localeCompare(b.name));
    const gone = s.out.slice().reverse().map((n) => s.players.find((p) => p.name === n)).filter(Boolean);
    return { alive, gone };
  };

  /* ---------- network ---------- */
  W.offset = 0;
  W.getState = async () => {
    const t0 = Date.now();
    const r = await fetch("/api/wsop", { cache: "no-store" });
    if (!r.ok) throw new Error("http " + r.status);
    const d = await r.json(), t1 = Date.now();
    if (d.now) W.offset = d.now - (t0 + t1) / 2;
    return d.state;
  };
  W.now = () => Date.now() + W.offset;
  W.getRsvps = async (game) => {
    const r = await fetch("/api/rsvp?game=" + (game || W.EVENT.date), { cache: "no-store" });
    if (!r.ok) throw new Error("http " + r.status);
    return W.cleanRsvps((await r.json()).responses);
  };
  // The RSVP API always adds "Kyler B." as host for every game (poker nights use that name).
  // At the WSOP the host goes by KB, so that entry is dropped here.
  W.HOST_ALIASES = ["kyler b."];
  W.cleanRsvps = (list) => (list || []).filter((r) => !W.HOST_ALIASES.includes(String(r.name || "").toLowerCase()));
  W.store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  };
  W.merge = (s) => {
    const m = Object.assign(W.fresh(), s || {});
    if (!m.started && (m.levelsText === W.OLD_LEVELS || m.levelsText === W.PREV_LEVELS)) { m.levelsText = W.DEFAULT_LEVELS; m.levelMin = 30; }
    return m;
  };
  // Level length before the first break vs. after it, e.g. { first: 30, later: 20 }.
  W.levelMins = (s) => {
    const L = W.levels(s), br = L.findIndex((x) => x.type === "break");
    const first = L.find((x) => x.type === "level"), after = L.slice(br + 1).find((x) => x.type === "level");
    return { first: first.min, later: (br > -1 && after ? after : first).min };
  };

  /* ---------- lineup poster ---------- */
  // Billing order is RSVP order (earliest RSVP headlines). Names with no RSVP time go last.
  W.billing = (rsvps, extra) => {
    const ins = W.cleanRsvps(rsvps).filter((r) => r.status === "in")
      .sort((a, b) => (a.at ? Date.parse(a.at) : Infinity) - (b.at ? Date.parse(b.at) : Infinity) || a.name.localeCompare(b.name))
      .map((r) => r.name);
    for (const n of extra || []) if (!ins.some((x) => x.toLowerCase() === n.toLowerCase())) ins.push(n);
    return ins;
  };
  W.poster = (names) => {
    const rows = [], sizes = [];
    let i = 0, r = 0;
    while (i < names.length) {
      const take = r === 0 ? 2 : r === 1 ? 3 : 4;
      rows.push(names.slice(i, i + take)); sizes.push(r === 0 ? "xl" : r === 1 ? "l" : "m");
      i += take; r++;
    }
    return rows.map((row, j) => `<div class="bill ${sizes[j]}">${row.map((n) => `<span>${W.esc(n)}</span>`).join('<i aria-hidden="true">♠</i>')}</div>`).join("");
  };
})();
