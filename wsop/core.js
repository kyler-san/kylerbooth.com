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

  // Blinds are typed and shown in dollars (.25/.50 is a quarter and a half dollar); inside they are kept in cents.
  // Long early levels so a $22.50 stack can play, then 20-minute levels (levelMin).
  // No built-in breaks and no automatic rebuy cutoff: the host pauses for a break and closes rebuys by hand.
  W.DEFAULT_LEVELS = [
    ".25/.50 40", ".50/1 30", ".75/1.50",
    "1/2", "1.50/3", "2/4",
    "3/6", "4/8", "6/12", "10/20", "15/30", "25/50", "50/100",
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
    levelMin: 20, rebuyThru: 0, houseCut: 0, payoutPct: "", tables: 2, dealers: false,
    levelsText: W.DEFAULT_LEVELS,
    clock: { running: false, idx: 0, left: null, endsAt: null },
    players: [], out: [], ko: [], feed: null, seq: 0,
  });

  /* ---------- starting stack planner ----------
     Given how many of each chip you own and how many stacks to make (players + rebuys), pick a
     per-player stack the way a tournament director would, not just an even split:
       - enough of the smallest chip (8-12) to post the early blinds without making change
       - total around 200 big blinds at the level-2 blinds, on a round number
       - 25-50 chips per stack so it's easy to handle
       - a few of the next chip for change, mostly mid chips, the top chip kept in the bank
         for color-ups and rebuys
     Also works out when the smallest chip can be colored up. */
  W.planStacks = (inv, n, L) => {
    const chips = W.CHIPS.map((c) => ({ ...c, have: Math.max(0, Math.floor(+(inv || {})[c.name] || 0)) })).sort((a, b) => a.v - b.v);
    n = Math.max(1, n | 0);
    const lv = L.filter((x) => x.type === "level"), ref = lv[1] || lv[0] || { sb: 25, bb: 50 };
    const target = 200 * ref.bb, caps = chips.map((c) => Math.floor(c.have / n)), hi = [20, 20, 25, 15, 6];
    const cur = chips.map(() => 0), last = chips.length - 1;
    let best = null;
    const score = (total, count) => {
      let s = (Math.abs(total - target) / target) * 100;
      s += total % 1000 === 0 ? 0 : total % 500 === 0 ? 2 : 8;
      s += Math.max(0, 25 - count) * 0.4 + Math.max(0, count - 50) * 0.4;
      s += Math.max(0, Math.min(8, caps[0]) - cur[0]) * 3 + Math.max(0, cur[0] - 14) * 0.6;
      if (caps[1] > 0) s += Math.max(0, Math.min(4, caps[1]) - cur[1]) + Math.max(0, cur[1] - 14) * 0.5;
      if (caps[2] > 0) s += Math.max(0, Math.min(6, caps[2]) - cur[2]) * 0.6;
      if (last >= 3) s += cur[last] * 1.2;
      return s;
    };
    const rec = (i, total, count) => {
      if (i === chips.length) { if (total > 0) { const sc = score(total, count); if (!best || sc < best.sc) best = { sc, cnt: cur.slice(), total, count }; } return; }
      const top = Math.min(caps[i], hi[i] ?? 10);
      for (let k = i === 0 ? Math.min(6, caps[0]) : 0; k <= top; k++) {
        if (total + k * chips[i].v > target * 1.6) break;
        cur[i] = k; rec(i + 1, total + k * chips[i].v, count + k);
      }
      cur[i] = 0;
    };
    rec(0, 0, 0);
    if (!best) return { chips, n, target, ref, total: 0, per: [], bank: chips, warn: chips.some((c) => c.have) ? "Not enough chips for " + n + " stacks." : "" };
    const per = chips.map((c, i) => ({ ...c, each: best.cnt[i] }));
    const bank = chips.map((c, i) => ({ ...c, left: c.have - best.cnt[i] * n }));
    // first level from which every blind is a multiple of the second-smallest chip: the small chip can be colored up then
    let colorUp = null;
    if (chips.length > 1 && per[0].each) {
      const v2 = chips[1].v;
      const ok = (from) => L.slice(from).every((x) => x.type === "break" || (x.sb % v2 === 0 && x.bb % v2 === 0));
      const i = L.findIndex((x, j) => j > 0 && x.type === "level" && ok(j));
      if (i > 0 && !ok(0)) colorUp = { idx: i, at: L[i], small: chips[0], next: chips[1] };
    }
    const warn = caps[0] < 8 && chips[0].have ? `Short on ${chips[0].name.toLowerCase()}s: ${n} stacks really want ${8 * n}, you have ${chips[0].have}.` : "";
    return { chips, n, target, ref, total: best.total, count: best.count, per, bank, colorUp, warn };
  };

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
  // Blind amounts are cents inside and dollars on screen: 25 shows as .25, 150 as 1.50, 5000 as 50.
  W.cash = (c) => { const d = c / 100; return d % 1 === 0 ? d.toLocaleString("en-US") : d < 1 ? d.toFixed(2).slice(1) : d.toFixed(2); };
  W.blinds = (L) => (L.type === "break" ? "Break" : W.cash(L.sb) + " / " + W.cash(L.bb) + (L.ante ? " (ante " + W.cash(L.ante) + ")" : ""));

  /* ---------- blind structure + clock ---------- */
  // A schedule typed the old way, in cents (25/50, 5000/10000): no decimals and a first small blind of 5 or more.
  const AMT = "(\\d*\\.?\\d+)";
  const LINE = new RegExp("^" + AMT + "\\s*\\/\\s*" + AMT + "(?:\\s*\\/\\s*" + AMT + ")?(?:\\s+(\\d+))?");
  W.inCents = (text) => {
    const lines = String(text || "").split(/\n|,/).map((l) => l.trim()).filter((l) => l && !/^break/i.test(l));
    const first = lines.length && lines[0].match(LINE);
    return !!first && !lines.some((l) => /\./.test(l)) && +first[1] >= 5;
  };
  // Rewrites a cents schedule in dollars, keeping level lengths and breaks.
  W.toDollars = (text) => String(text || "").split("\n").map((raw) => {
    const m = raw.trim().match(LINE); if (!m) return raw.trim();
    return [m[1], m[2], m[3]].filter((x) => x != null).map((x) => W.cash(+x)).join("/") + (m[4] ? " " + m[4] : "");
  }).join("\n");
  W.levels = (s) => {
    const out = []; let n = 0; const mult = W.inCents(s.levelsText) ? 1 : 100;
    for (const raw of String(s.levelsText || "").split(/\n|,/)) {
      const line = raw.trim().toLowerCase(); if (!line) continue;
      if (/^break/.test(line)) continue; // no scheduled breaks: the host pauses the clock for those
      const m = line.match(LINE), c = (x) => Math.round(+x * mult);
      if (m) out.push({ type: "level", n: ++n, sb: c(m[1]), bb: c(m[2]), ante: m[3] ? c(m[3]) : 0, min: +(m[4] || s.levelMin || 20) });
    }
    return out.length ? out : [{ type: "level", n: 1, sb: 25, bb: 50, ante: 0, min: s.levelMin || 20 }];
  };

  // Where the clock is at server time `now`. Levels roll forward on their own while it runs.
  // Breaks are manual: the host pauses the clock and the TV shows "On break". (W.levels skips "break" lines,
  // so the break handling below never triggers.)
  W.clock = (s, now) => {
    const L = W.levels(s), c = s.clock || {};
    let idx = Math.min(Math.max(0, c.idx | 0), L.length - 1);
    const dur = (i) => (L[i].type === "break" ? 0 : L[i].min * 60000);
    let left = c.left == null ? dur(idx) : c.left, endsAt = null, running = !!c.running;
    if (running && c.endsAt) {
      let e = c.endsAt;
      while (now >= e && idx < L.length - 1) {
        idx++;
        if (L[idx].type === "break") { running = false; break; }
        e += dur(idx);
      }
      left = running ? Math.max(0, e - now) : 0; endsAt = running ? e : null;
    }
    const cur = L[idx];
    if (cur.type === "break") { running = false; left = 0; endsAt = null; }
    const next = L.slice(idx + 1).find((x) => x.type === "level") || null;
    // Rebuys stay open until the host closes them on the host page (s.rebuysClosed). No level-based cutoff.
    const thruIdx = -1, rebuysOpen = !s.rebuysClosed;
    const lastLevel = cur.type === "level" ? cur : [...L.slice(0, idx)].reverse().find((x) => x.type === "level") || L[0];
    return { L, idx, cur, next, left, endsAt, running, onBreak: cur.type === "break", rebuysOpen, thruIdx, levelNo: lastLevel.n, dur };
  };
  // Play time left until rebuys close: the rest of this level plus every level up to the last rebuy level.
  // Built from the same clock, so a pause freezes it, added or removed time moves it, and breaks don't count.
  W.rebuyLeft = (s, k) => {
    if (!k.rebuysOpen) return { closed: true };
    if (!(s.rebuyThru > 0) || k.thruIdx === -1) return { all: true };
    let t = k.onBreak ? 0 : k.left;
    for (let i = k.idx + 1; i <= k.thruIdx; i++) t += k.dur(i);
    return { ms: t };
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

  // Starting blinds set when seats are drawn: "SB", "BB" or null for this player.
  W.blindOf = (s, name) => {
    for (const b of Object.values(s.blindSeats || {})) { if (b.sb === name) return "SB"; if (b.bb === name) return "BB"; }
    return null;
  };
  // Who has the dealer button at the start (no designated dealers): the seat just before the small blind.
  // Heads-up, the button is the small blind. Seat charts drawn before this existed work it out from the small blind.
  W.buttonOf = (s, name) => {
    if (s.dealers) return false;
    for (const [t, b] of Object.entries(s.blindSeats || {})) {
      let btn = b.btn;
      if (!btn) {
        const at = s.players.filter((p) => String(p.table) === String(t)).sort((x, y) => x.seat - y.seat), i = at.findIndex((p) => p.name === b.sb);
        if (i > -1) btn = at.length === 2 ? b.sb : at[(i - 1 + at.length) % at.length].name;
      }
      if (btn === name) return true;
    }
    return false;
  };

  // Seat-chip labels: initials for two-word names, first two letters otherwise; three letters if two players would match.
  W.seatLabels = (s) => {
    const base = (n) => { const w = n.replace(/[^A-Za-z0-9 ]/g, "").trim().split(/\s+/); return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase(); };
    const names = s.players.map((p) => p.name), b = {}, out = {};
    names.forEach((n) => (b[n] = base(n)));
    names.forEach((n) => (out[n] = names.some((m) => m !== n && b[m] === b[n]) ? n.replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase() : b[n]));
    return out;
  };
  // The seat chart, shared by the TV and the host phone so both draw the same picture: each table a wide felt oval
  // with a chip per seat. A designated dealer sits top center; seat 1 is on the dealer's left and seats run clockwise.
  // Starting blinds get a ring and an SB / BB tag; with no designated dealer, the button gets a D tag. Busted players drop off.
  // opts.first: chips show first names (the TV) instead of initials (the phone). Shared first names use the full name.
  W.seatMap = (s, opts) => {
    const a = W.alive(s).filter((p) => p.table), T = [...new Set(a.map((p) => p.table))].sort();
    if (!T.length) return "";
    const first = (n) => n.trim().split(/\s+/)[0], d = s.dealers ? 1 : 0;
    const lab = opts && opts.first
      ? Object.fromEntries(a.map((p) => [p.name, a.some((q) => q !== p && first(q.name).toLowerCase() === first(p.name).toLowerCase()) ? p.name : first(p.name)]))
      : W.seatLabels(s);
    return `<div class="tbls n${T.length}${opts && opts.first ? " named" : ""}">${T.map((t) => {
      const at = a.filter((p) => p.table === t).sort((x, y) => x.seat - y.seat), n = Math.max(at.length + d, 2);
      const pos = (i) => { const r = ((-90 + (i * 360) / n) * Math.PI) / 180; return `left:${(50 + 47 * Math.cos(r)).toFixed(1)}%;top:${(50 + 44 * Math.sin(r)).toFixed(1)}%`; };
      return `<div class="tbl"><div class="lbl">Table ${t}</div><div class="felt">${d ? `<span class="seat dealer" style="${pos(0)}" title="Dealer">Dealer</span>` : ""}${at.map((p, i) => {
        const bl = W.blindOf(s, p.name), bt = W.buttonOf(s, p.name);
        const tags = (bt ? `<b class="d">D</b>` : "") + (bl ? `<b class="${bl.toLowerCase()}">${bl}</b>` : "");
        return `<span class="seat ${bl ? bl.toLowerCase() : bt ? "btn" : ""}" style="${pos(i + d)}" title="Seat ${p.seat}: ${W.esc(p.name)}${bt ? ", dealer" : ""}${bl ? ", " + bl : ""}">${W.esc(lab[p.name])}${tags ? `<i>${tags}</i>` : ""}</span>`;
      }).join("")}</div></div>`;
    }).join("")}</div>`;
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
    if (!m.started && (m.levelsText === W.OLD_LEVELS || m.levelsText === W.PREV_LEVELS)) { m.levelsText = W.DEFAULT_LEVELS; m.levelMin = 20; }
    // Before a game: a schedule that opens 25/25 becomes the default (the first level is always .25/.50),
    // and any other schedule still written in cents is rewritten in dollars.
    // Scheduled breaks are gone: tidy "break" lines out of a saved schedule before the game.
    if (!m.started && /^\s*break/im.test(m.levelsText || "")) m.levelsText = m.levelsText.split("\n").filter((l) => !/^\s*break/i.test(l)).join("\n");
    if (!m.started && W.inCents(m.levelsText)) m.levelsText = /^\s*25\s*\/\s*25\b/.test(m.levelsText) ? W.DEFAULT_LEVELS : W.toDollars(m.levelsText);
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
  // TV screensaver billing: these headline, in this order, when they're in. Everyone else follows in RSVP order.
  // Billing tiers everywhere (TV and invite): the top row, the second row, then everyone else four to a row in RSVP order.
  W.TIERS = [["Wook Prince", "KB"], ["Wavey Davey", "Lee", "Cook"]];
  W.HEADLINERS = W.TIERS.flat();
  // Rows of names, one per tier (a tier with nobody in yet comes back empty), then the rest in fours.
  W.tierRows = (names) => {
    const k = (n) => n.toLowerCase(), used = new Set(), rows = [];
    W.TIERS.forEach((t) => { const row = t.map((h) => names.find((n) => k(n) === k(h))).filter(Boolean); row.forEach((n) => used.add(n)); rows.push(row); });
    const rest = names.filter((n) => !used.has(n));
    for (let i = 0; i < rest.length; i += 4) rows.push(rest.slice(i, i + 4));
    return rows;
  };
  W.headline = (names) => {
    const k = (n) => n.toLowerCase(), top = W.HEADLINERS.map((h) => names.find((n) => k(n) === k(h))).filter(Boolean);
    return [...top, ...names.filter((n) => !top.includes(n))];
  };
  // Separators between names cycle through the four suits. ︎ keeps TVs from drawing them as emoji.
  W.SUITS = ["♠", "♥", "♦", "♣"];
  W.suit = (i) => `<i class="suit${i % 4 === 1 || i % 4 === 2 ? " red" : ""}" aria-hidden="true">${W.SUITS[i % 4]}︎</i>`;
  W.poster = (names) => {
    let s = 0;
    return W.tierRows(names).map((row, j) => (row.length ? `<div class="bill ${j === 0 ? "xl" : j === 1 ? "l" : "m"}">${row.map((n) => `<span>${W.esc(n)}</span>`).reduce((h, x, k) => h + (k ? W.suit(s++) : "") + x, "")}</div>` : "")).join("");
  };
})();
