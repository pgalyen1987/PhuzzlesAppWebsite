// Browser checks for phuzzles.app, run on a checkout before main is pushed (a push to main deploys the site).
//   node tools/test/site-check.mjs [root]     (root: the folder served as phuzzles.app; default this checkout)
// It drives a private headless Chromium. Every request to https://phuzzles.app is answered from root with GitHub
// Pages' rules, so /puzzle/<id> gets 404.html with a 404 as it does live. Firebase is stubbed with one made-up puzzle
// per check, or the real SDK runs with sign-up answered here, so nothing signs in, reads or writes production.
// Photos are answered with a local PNG, cloud functions are blocked, and every Analytics hit is answered inside the
// browser, so nothing is recorded. The real gtag.js and Firebase SDK still load from Google, so it needs a network.
// Needs playwright-core and Chromium: PLAYWRIGHT_CORE (a playwright-core folder) and CHROMIUM, by default
// ~/agent-browser's playwright-core and /usr/bin/chromium.
// Every check opens its own browser context, so they run side by side, AT_ONCE at a time (default 5): about 30 s
// where one after another took 103 s. Lines therefore print in the order they finish.
// Written in the 2026-10-05 fix run, from the before/after harness that showed each of these fixes.
import { createRequire } from "node:module";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, extname, dirname } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(join(homedir(), "agent-browser", "package.json"));
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const PNG = readFileSync(join(ROOT, "logo-128.png"));

// ── GitHub Pages, as observed live ───────────────────────────────────────────────────────────────────────────
// /x/ -> x/index.html; /x -> the file x, else x.html, else a 301 to /x/ when x/index.html exists; anything else is
// 404.html WITH status 404; an extensionless file is application/octet-stream.
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".md": "text/markdown; charset=utf-8", ".txt": "text/plain; charset=utf-8",
  ".pdf": "application/pdf", ".xml": "application/xml" };
const isFile = (p) => existsSync(p) && statSync(p).isFile();
function pagesAnswer(url) {
  const u = new URL(url);
  let path;
  try { path = decodeURIComponent(u.pathname); } catch (e) { path = null; }
  const notFound = () => ({ status: 404, contentType: TYPES[".html"], body: readFileSync(join(ROOT, "404.html")) });
  if (path === null || path.includes("\0") || path.split("/").includes("..")) return notFound();
  const fsPath = join(ROOT, path);
  if (path.endsWith("/")) {
    const idx = join(fsPath, "index.html");
    return isFile(idx) ? { status: 200, contentType: TYPES[".html"], body: readFileSync(idx) } : notFound();
  }
  if (isFile(fsPath)) return { status: 200, contentType: TYPES[extname(fsPath)] || "application/octet-stream", body: readFileSync(fsPath) };
  if (isFile(fsPath + ".html")) return { status: 200, contentType: TYPES[".html"], body: readFileSync(fsPath + ".html") };
  if (isFile(join(fsPath, "index.html"))) return { status: 301, headers: { location: u.pathname + "/" + u.search } };
  return notFound();
}

// ── Firebase, stood in for: sign-in, and one doc get (or a query) answered from the scenario ─────────────────
const firebaseStub = (scen) => `
window.__SCEN = ${JSON.stringify(scen)};
// A number in potdAt or sentAt becomes an object with toMillis(), as Firestore hands timestamps over.
if (window.__SCEN.doc) for (const k of ["potdAt", "sentAt"]) { const v = window.__SCEN.doc[k]; if (typeof v === "number") window.__SCEN.doc[k] = { toMillis: () => v }; }
window.firebase = {
  initializeApp(){},
  auth(){ return { signInAnonymously(){
    const a = window.__SCEN.auth;
    if (a === 'busy') return Promise.reject({ code: 'auth/too-many-requests' });
    if (a === 'offline') return Promise.reject({ code: 'auth/network-request-failed' });
    return Promise.resolve({}); } }; },
  firestore(){
    const S = window.__SCEN;
    const snap = (id, d) => ({ id, exists: !!d, data: () => d, get: (k) => d && d[k] });
    return { collection(){ return {
      doc(id){ return { get(){
        if (S.getError) return Promise.reject({ code: S.getError });
        return Promise.resolve(snap(id, S.doc || null)); } }; },
      where(){ return { get(){ return Promise.resolve({ docs: S.doc ? [snap(S.dailyId || 'DailyDoc12345', S.doc)] : [] }); } }; }
    }; } };
  }
};`;

// A scenario document in Firestore's REST shape, which is what the solver and /today read now. The rules read a
// puzzle's own fields, so private, deleted and never-existed all come back 403 — the install funnel — and that is
// what a scenario with no doc has to answer, not a 404 (which the page words as a broken link).
const restValue = (k, v) =>
  (k === "potdAt" || k === "sentAt") && typeof v === "number" ? { timestampValue: new Date(v).toISOString() }
  : typeof v === "string" ? { stringValue: v }
  : typeof v === "boolean" ? { booleanValue: v }
  : typeof v === "number" ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
  : Array.isArray(v) ? { arrayValue: { values: v.map((x) => restValue("", x)) } }
  : v && typeof v === "object" ? { mapValue: { fields: restFields(v) } } : { nullValue: null };
const restFields = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, restValue(k, v)]));
const DENIED = { status: 403, json: { error: { code: 403, status: "PERMISSION_DENIED", message: "Missing or insufficient permissions." } } };
function restAnswer(scen, url) {
  if (scen.getError) return DENIED;
  if (url.includes(":runQuery")) return { status: 200, json: scen.doc
    ? [{ document: { name: `projects/phuzzles/databases/(default)/documents/puzzles/${scen.dailyId || "DailyDoc12345"}`, fields: restFields(scen.doc) } }]
    : [{}] };
  return scen.doc ? { status: 200, json: { fields: restFields(scen.doc) } } : DENIED;
}

// One private context. scen: stub Firebase with it; realSdk: load Google's SDK, with sign-up answered "busy" here or
// cut off; gtag: load the real gtag.js (its collect hits are still answered here).
async function open(browser, { scen = null, realSdk = false, signUp = "block", gtag = false, ua = null, still = false, dpr = 1 } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: dpr, acceptDownloads: false, ...(ua ? { userAgent: ua } : {}), ...(still ? { reducedMotion: "reduce" } : {}) });
  const p = await ctx.newPage();
  const seen = { collect: [], errors: [], storage: [], pages: [] };
  p.on("pageerror", (e) => seen.errors.push(String(e.message).slice(0, 160)));
  if (scen) await p.addInitScript(firebaseStub(scen));
  await ctx.route("**/*", async (route) => {
    const req = route.request(), u = req.url();
    let h; try { h = new URL(u).hostname; } catch (e) { return route.abort(); }
    if (h === "phuzzles.app") { seen.pages.push({ url: u, referer: req.headers()["referer"] || null }); return route.fulfill(pagesAnswer(u)); }
    if (h === "www.gstatic.com" && u.includes("/firebasejs/")) return realSdk ? route.continue() : route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
    if (h === "identitytoolkit.googleapis.com") {
      if (signUp === "busy" || (scen && scen.auth === "busy")) return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: 400, message: "TOO_MANY_ATTEMPTS_TRY_LATER", errors: [{ message: "TOO_MANY_ATTEMPTS_TRY_LATER", domain: "global", reason: "invalid" }] } }) });
      // The solver dropped the compat SDK for REST on 2026-10-29 (js/firestore-rest.js), so window.firebase
      // no longer stands in for it: a scenario's sign-in and document now have to be answered over HTTP.
      if (scen && scen.auth === "ok") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ idToken: "harness-token", refreshToken: "harness-refresh", expiresIn: "3600" }) });
      return route.abort("internetdisconnected");
    }
    if (h === "firestore.googleapis.com" && u.includes("/documents") && scen) {
      const body = restAnswer(scen, u);
      return route.fulfill({ status: body.status, contentType: "application/json", body: JSON.stringify(body.json) });
    }
    if (h === "firebasestorage.googleapis.com" || h === "evil.example") {
      seen.storage.push(u);
      // scen.lost: a file Storage does not have, for the cases where a picture fails to arrive.
      if (scen && scen.lost && u.includes(scen.lost)) return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
      return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    }
    if (h.endsWith("google-analytics.com") || h.endsWith("analytics.google.com") || u.includes("/g/collect")) {
      seen.collect.push({ url: u, body: req.postData() || "" });
      return route.fulfill({ status: 204, body: "" });
    }
    if (h === "www.googletagmanager.com") return gtag ? route.continue() : route.abort();
    return route.abort(); // firestore, securetoken, cloud functions and anything else
  });
  return { ctx, p, seen };
}

// Every event Analytics was handed, with the hit's shared parameters (dl, dr, dt) merged in.
function gaEvents(seen) {
  const out = [];
  for (const c of seen.collect) {
    const shared = Object.fromEntries(new URL(c.url).searchParams.entries());
    for (const line of c.body ? c.body.split("\n").filter(Boolean) : [""]) out.push({ ...shared, ...Object.fromEntries(new URLSearchParams(line).entries()) });
  }
  return out;
}
const visible = (p) => p.evaluate(() => ["loading", "game", "won", "install", "notfound", "none"]
  .filter((id) => { const e = document.getElementById(id); return e && !e.classList.contains("hidden") && !e.hidden; })
  .map((id) => id + ":" + (document.querySelector("#" + id + " h1")?.textContent || "").trim()));
const miniShown = (p) => p.evaluate(() => ["play", "empty"].filter((id) => document.getElementById(id) && !document.getElementById(id).hidden));

// Solve a mounted board by clicking: which piece a cell shows is read from its background position.
async function solveByClicking(p) {
  for (let guard = 0; guard < 80; guard++) {
    const s = await p.evaluate(() => {
      const tiles = [...document.querySelectorAll("#board .tile")];
      const pos = tiles.map((t) => t.style.backgroundPosition);
      const key = (v) => { const [x, y] = v.split(" ").map(parseFloat); return [y, x]; };
      const sorted = [...new Set(pos)].sort((a, b) => { const A = key(a), B = key(b); return A[0] - B[0] || A[1] - B[1]; });
      return { order: pos.map((v) => sorted.indexOf(v)), done: document.getElementById("board").classList.contains("solved") };
    });
    if (s.done) return true;
    const cell = s.order.findIndex((k, i) => k !== i);
    if (cell < 0) return true;
    const tiles = p.locator("#board .tile");
    await tiles.nth(s.order.indexOf(cell)).click();
    await tiles.nth(cell).click();
    await p.waitForTimeout(60);
  }
  return false;
}

// ── The checks ───────────────────────────────────────────────────────────────────────────────────────────────
const BUCKET = "https://firebasestorage.googleapis.com/v0/b/phuzzles.firebasestorage.app/o/";
const ANDROID = BUCKET + "puzzles%2Fuid1%2Fa.jpg?alt=media&token=t-1";
const IOS = ANDROID.replace("googleapis.com/", "googleapis.com:443/"); // the iPhone app's SDK names the port
const EVIL = "https://evil.example/track.png";
const QUOTE = ANDROID.replace("a.jpg", "a.jpg')");
const CLIMB = BUCKET + "a/../../../someone-elses.appspot.com/o/x.jpg?alt=media"; // the browser resolves the ../ first
const link = (imageUrl) => ({ imageUrl, difficulty: "EASY", senderUsername: "tester", receiverId: "__link__", senderId: "u1", linkShared: true });
const ID = "QAtestNotARealId123";

let failed = 0;
const check = (name, ok, detail) => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  " + JSON.stringify(detail).slice(0, 400)}`); };
const noErrors = [];
const jobs = [];
const job = (fn) => jobs.push(fn);

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium", headless: true, args: ["--no-sandbox"] });
try {
  // Which photos the shared-link solver plays: our bucket in either app's form, nothing else.
  const has = (r, s) => r.views.some((v) => v.startsWith(s));
  job(async () => {
  const solver = {};
  await Promise.all([["android", ANDROID], ["ios", IOS], ["foreign", EVIL], ["quote", QUOTE], ["climb", CLIMB]].map(async ([name, url]) => {
    const { ctx, p, seen } = await open(browser, { scen: { auth: "ok", doc: link(url) } });
    await p.goto("https://phuzzles.app/puzzle/HarnessDoc123", { waitUntil: "load" });
    await p.waitForTimeout(1500);
    const views = await visible(p);
    const solved = name === "ios" && views.some((v) => v.startsWith("game")) ? await solveByClicking(p) : null;
    solver[name] = { views, solved, photos: seen.storage.length };
    noErrors.push(...seen.errors);
    await ctx.close();
  }));
  check("solver: an Android photo plays", has(solver.android, "game"), solver.android);
  check("solver: an iPhone photo (:443) plays and solves", has(solver.ios, "game") && solver.ios.solved === true, solver.ios);
  check("solver: a foreign host gets the install wall, nothing fetched", has(solver.foreign, "install") && solver.foreign.photos === 0, solver.foreign);
  check("solver: a quote in the address gets the install wall", has(solver.quote, "install") && solver.quote.photos === 0, solver.quote);
  check("solver: a ../ out of our bucket gets the install wall, nothing fetched", has(solver.climb, "install") && solver.climb.photos === 0, solver.climb);
  });

  // The mini app's copy of the same check.
  job(async () => {
  const mini = {};
  await Promise.all([["android", ANDROID], ["ios", IOS], ["foreign", EVIL], ["climb", CLIMB]].map(async ([name, url]) => {
    const { ctx, p, seen } = await open(browser, { scen: { auth: "ok", doc: link(url) } });
    await p.goto("https://phuzzles.app/mini/?p=HarnessDoc1234567", { waitUntil: "load" });
    await p.waitForTimeout(1500);
    mini[name] = { shown: await miniShown(p), photos: seen.storage.length };
    noErrors.push(...seen.errors);
    await ctx.close();
  }));
  check("mini: an Android photo plays", mini.android.shown.includes("play"), mini.android);
  check("mini: an iPhone photo (:443) plays", mini.ios.shown.includes("play"), mini.ios);
  check("mini: a foreign host is refused, nothing fetched", mini.foreign.shown.includes("empty") && mini.foreign.photos === 0, mini.foreign);
  check("mini: a ../ out of our bucket is refused, nothing fetched", mini.climb.shown.includes("empty") && mini.climb.photos === 0, mini.climb);
  });

  // Analytics never gets a link puzzle's id (it is the puzzle's only key), and the pages opened from one learn only
  // the origin. A solved link puzzle, then the brand link home; the same on the mini app.
  job(async () => {
    const { ctx, p, seen } = await open(browser, { scen: { auth: "ok", doc: link(ANDROID) }, gtag: true });
    await p.goto(`https://phuzzles.app/puzzle/${ID}?utm_source=test&utm_medium=qa`, { waitUntil: "load" });
    await p.waitForTimeout(2500);
    await solveByClicking(p);
    await p.waitForTimeout(1500);
    await p.click("a.brand"); await p.waitForLoadState("load"); await p.waitForTimeout(2500);
    const homeReferrer = await p.evaluate(() => document.referrer);
    await p.goto(`https://phuzzles.app/mini/?p=${ID}&utm_source=test&utm_medium=qa`, { waitUntil: "load" });
    await p.waitForTimeout(2500);
    await p.click("a.brand"); await p.waitForLoadState("load"); await p.waitForTimeout(2500);
    const miniHomeReferrer = await p.evaluate(() => document.referrer);
    await p.goto("about:blank"); await p.waitForTimeout(500);
    await ctx.close();
    const evs = gaEvents(seen);
    const leaks = evs.filter((e) => JSON.stringify(e).includes(ID)).map((e) => e.en + " " + (e.dl || ""));
    check("analytics: hits were seen at all (real gtag.js loaded)", evs.some((e) => e.en === "page_view"), evs.length);
    check("analytics: no hit carries a link puzzle's id (/puzzle/ and /mini/)", leaks.length === 0, leaks);
    check("referrer: the homepage and the mini app's home see only https://phuzzles.app/",
      homeReferrer === "https://phuzzles.app/" && miniHomeReferrer === "https://phuzzles.app/", { homeReferrer, miniHomeReferrer });
    noErrors.push(...seen.errors);
  });
  // The daily is public: its events name it (puzzle_id), its page view still goes without the id, and it plays.
  job(async () => {
    const DID = "DailyDoc12345678";
    const doc = { imageUrl: ANDROID, difficulty: "EASY", senderUsername: "phuzzles", senderId: "phuzzles-official", receiverId: "__potd__",
      isPotd: true, isPublic: true, potdAt: Date.now(), message: "Puzzle of the Day.\nA corgi." };
    const { ctx, p, seen } = await open(browser, { scen: { auth: "ok", doc }, gtag: true });
    await p.goto(`https://phuzzles.app/solve/${DID}?utm_source=potd-share&utm_medium=share`, { waitUntil: "load" });
    await p.waitForTimeout(2500);
    const title = await p.textContent("#game-title");
    await solveByClicking(p);
    await p.waitForTimeout(1500);
    const share = await p.evaluate(() => !!document.getElementById("share-today"));
    const won = await p.textContent("#won h1");
    await p.click("a.brand"); await p.waitForLoadState("load"); await p.waitForTimeout(2000);
    await ctx.close();
    const evs = gaEvents(seen);
    // Either wording the page can end on: the fewest-possible solve (991d1b9) or a count against it.
    check("daily: plays as Today's Phuzzle, says the swaps, offers Share",
      title === "Today's Phuzzle" && /^Solved in \d+ swaps?(, the fewest possible| \(fewest possible: \d+\))\.$/.test(won) && share, { title, won, share });
    check("daily: no id in the page address Analytics gets, puzzle_id on open and solve",
      !evs.some((e) => (e.dl || "").includes(DID)) && ["puzzle_open", "puzzle_solved_web"].every((n) => evs.some((e) => e.en === n && e["ep.puzzle_id"] === DID)),
      evs.map((e) => e.en + " " + (e["ep.puzzle_id"] || "") + " " + (e.dl || "")));
    noErrors.push(...seen.errors);
  });
  // A refused anonymous sign-up, and no connection at all, say so instead of asking for an install; the real SDK.
  for (const [mode, signUp] of [["busy", "busy"], ["offline", "block"]]) {
    for (const path of ["/puzzle/OVSjHWR0soePRAALlSW8", "/solve/OVSjHWR0soePRAALlSW8", "/today/"]) job(async () => {
      const { ctx, p, seen } = await open(browser, { realSdk: true, signUp, gtag: mode === "busy" });
      await p.goto("https://phuzzles.app" + path, { waitUntil: "load" });
      await p.waitForTimeout(mode === "offline" ? 9000 : 5000);
      const views = await visible(p);
      const want = (path === "/today/" ? "none:" : "notfound:") + (mode === "busy" ? "Too many" : "Couldn");
      check(`${mode}: ${path} says so`, views.some((v) => v.startsWith(want)), views);
      if (mode === "busy" && path.startsWith("/puzzle/")) {
        const leaks = gaEvents(seen).filter((e) => JSON.stringify(e).includes("OVSjHWR0soePRAALlSW8")).map((e) => e.en);
        check("busy: the refused sign-up's hits carry no id", leaks.length === 0, leaks);
      }
      noErrors.push(...seen.errors);
      await ctx.close();
    });
  }
  // Malformed escapes, a missing puzzle, a private one, and a keyboard.
  for (const path of ["/puzzle/%C0%80", "/puzzle/%FF", "/solve/abc%E2%28"]) job(async () => {
    const { ctx, p, seen } = await open(browser, { scen: { auth: "ok", doc: link(ANDROID) } });
    await p.goto("https://phuzzles.app" + path, { waitUntil: "load" });
    await p.waitForTimeout(1500);
    const views = await visible(p);
    check(`malformed ${path} says Page not found`, views.some((v) => v.startsWith("notfound:Page not found")), views);
    noErrors.push(...seen.errors);
    await ctx.close();
  });
  for (const [name, scen] of [["missing", { auth: "ok", doc: null }], ["private", { auth: "ok", getError: "permission-denied" }]]) job(async () => {
    const { ctx, p, seen } = await open(browser, { scen });
    await p.goto("https://phuzzles.app/puzzle/HarnessDoc123", { waitUntil: "load" });
    await p.waitForTimeout(1200);
    const views = await visible(p);
    check(`a ${name} puzzle gets the install wall`, views.some((v) => v.startsWith("install")), views);
    noErrors.push(...seen.errors);
    await ctx.close();
  });
  // Every App Store button on this page must name the surface it was tapped from. Play gets a
  // `referrer`; App Store Connect reads none of that and attributes on `ct` alone, so a bare
  // apps.apple.com link makes an iPhone install from a shared puzzle unattributable for good.
  {
    const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
    const tagged = (href, ct) => href === `https://apps.apple.com/app/id6766833614?ct=${ct}&mt=8`;
    for (const [name, ua, sel] of [["a laptop", null, '#inst-stores a[data-store="app_store"]'], ["an iPhone", IPHONE, "#inst-play"]]) job(async () => {
      const { ctx, p, seen } = await open(browser, { scen: { auth: "ok", doc: null }, ua });
      await p.goto("https://phuzzles.app/puzzle/HarnessDoc123", { waitUntil: "load" });
      await p.waitForTimeout(1200);
      const href = await p.getAttribute(sel, "href").catch(() => null);
      check(`install wall on ${name}: the App Store link carries ct=solve_install_wall`, tagged(href, "solve_install_wall"), href);
      noErrors.push(...seen.errors);
      await ctx.close();
    });
    job(async () => {
    const { ctx, p, seen } = await open(browser, { scen: { auth: "ok", doc: link(ANDROID) } });
    await p.goto("https://phuzzles.app/puzzle/HarnessDoc123", { waitUntil: "load" });
    await p.waitForTimeout(1500);
    const solved = await solveByClicking(p);
    await p.waitForTimeout(600);
    const href = await p.getAttribute('#won-stores a[data-store="app_store"]', "href").catch(() => null);
    check("solved on a laptop: the App Store badge carries ct=solve_solved", solved && tagged(href, "solve_solved"), { solved, href });
    noErrors.push(...seen.errors);
    await ctx.close();
    });

    // A phone leads with its own store (2026-12-27): one button, in the same tab, with the tags the badges carried,
    // so installs from a solved puzzle stay one series in both stores' reports. The maker is second, and there is
    // no badge for the store that phone cannot use.
    const PIXEL = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
    const play = "https://play.google.com/store/apps/details?id=rebelstudios.phuzzles.app&referrer=" + encodeURIComponent("utm_source=puzzle_link&utm_medium=web_solver");
    for (const [name, ua, right] of [["an iPhone", IPHONE, (h) => tagged(h, "solve_solved")], ["an Android phone", PIXEL, (h) => h === play]]) job(async () => {
      const v = await open(browser, { scen: { auth: "ok", doc: link(ANDROID) }, ua });
      await v.p.goto("https://phuzzles.app/puzzle/HarnessDoc123", { waitUntil: "load" });
      await v.p.waitForTimeout(1500);
      const done = await solveByClicking(v.p);
      await v.p.waitForTimeout(600);
      const s = await v.p.evaluate(() => {
        const shown = (e) => !!e && !e.classList.contains("hidden") && e.getClientRects().length > 0;
        const acts = [...document.querySelectorAll("#won a.btn, #won button.btn")].filter(shown);
        return { ids: acts.map((a) => a.id), href: acts[0] ? acts[0].href : null, target: acts[0] ? acts[0].target : null,
          why: shown(document.getElementById("won-why")), badges: document.querySelectorAll("#won-stores a").length };
      });
      check(`solved on ${name}: its own store first and tagged, the maker second, no badges`,
        done && s.ids[0] === "cta-app" && s.ids[1] === "cta-make" && right(s.href) && !s.target && s.why && s.badges === 0 && !(await v.p.innerText("#won")).includes("move too"), { done, ...s });
      noErrors.push(...v.seen.errors);
      await v.ctx.close();
    });
  }
  // A GIF puzzle (Android 1.4.9 sends them) moves on the board and at the reveal. "Yours can move too" is said where
  // the app can make one: not on an iPhone. Someone who asks their device for less motion gets the still copy.
  {
    const GIF = { ...link(BUCKET + "puzzles%2Fuid1%2Fa.gif?alt=media&token=t-1"), thumbnailUrl: BUCKET + "thumbnails%2Fuid1%2Fa.jpg?alt=media&token=t-2", mediaType: "gif" };
    const UA = { laptop: null, iPhone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
      "Android phone": "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" };
    for (const [name, still] of [["laptop", false], ["iPhone", false], ["Android phone", false], ["laptop", true]]) job(async () => {
      const v = await open(browser, { scen: { auth: "ok", doc: GIF }, ua: UA[name], still });
      await v.p.goto("https://phuzzles.app/puzzle/HarnessDoc123", { waitUntil: "load" });
      await v.p.waitForTimeout(1500);
      const board = await v.p.evaluate(() => ({ pic: getComputedStyle(document.querySelector("#board .tile")).backgroundImage, sub: document.getElementById("game-sub").textContent }));
      const done = await solveByClicking(v.p);
      await v.p.waitForTimeout(600);
      const s = await v.p.evaluate(() => { const shown = (e) => !!e && !e.classList.contains("hidden") && e.getClientRects().length > 0;
        const links = [document.getElementById("cta-app"), ...document.querySelectorAll("#won-stores a")].filter(shown).map((a) => a.href);
        return { pic: document.getElementById("won-img").src, text: document.getElementById("won").innerText, play: links.find((h) => h.includes("play.google.com")) || null }; });
      const want = still ? "a.jpg" : "a.gif", asked = v.seen.storage.some((u) => u.includes("a.gif"));
      check(`GIF puzzle on ${name === "laptop" ? "a laptop" : name === "iPhone" ? "an iPhone" : "an Android phone"}${still ? " that asks for less motion: shown still, and says why" : ": moves on the board and at the reveal"}`,
        done && board.pic.includes(want) && s.pic.includes(want) && asked === !still && board.sub.startsWith(still ? "This puzzle moves, but your device asks for less motion" : "This one moves."), { done, ...board, ...s, asked });
      const pitched = s.text.includes("Yours can move too. Moving puzzles are made in the Android app.");
      check(`  ${name === "iPhone" ? "and does not offer what the iPhone app cannot do" : "and says where they are made, with its own store tag"}`,
        name === "iPhone" ? !pitched && !s.play : pitched && decodeURIComponent(s.play || "").includes("utm_content=gif"), s);
      noErrors.push(...v.seen.errors);
      await v.ctx.close();
    });
  }
  // The burst when a puzzle is solved is drawn on a canvas over the page. A phone has two or three pixels to each
  // of the page's, and the canvas has to stay the size of the screen or the burst lands twice as far out as the board.
  job(async () => {
    const v = await open(browser, { scen: { auth: "ok", doc: link(ANDROID) }, dpr: 2 });
    await v.p.goto("https://phuzzles.app/puzzle/HarnessDoc123", { waitUntil: "load" });
    await v.p.waitForTimeout(1500);
    await v.p.evaluate(() => { new MutationObserver(() => { const c = document.querySelector("canvas.confetti"); if (c && !window.__burst) { const r = c.getBoundingClientRect();
      window.__burst = { canvas: Math.round(r.width) + "x" + Math.round(r.height), screen: innerWidth + "x" + innerHeight, store: c.width + "x" + c.height }; } }).observe(document.body, { childList: true }); });
    await solveByClicking(v.p);
    await v.p.waitForTimeout(400);
    const b = await v.p.evaluate(() => window.__burst || null);
    check("solved burst on a phone: the canvas is the size of the screen, with two pixels to each of its own", !!b && b.canvas === b.screen && b.store === "780x1688", b);
    noErrors.push(...v.seen.errors);
    await v.ctx.close();
  });
  // A moving Puzzle of the Day (the studio's, from 2027-01-04) where the board is not the solver's: the widget other
  // sites frame, and the mini app. It moves; someone who asks their device for less motion gets the still copy and the
  // GIF is never fetched; and if the still copy is missing or lost, the moving picture is the only puzzle there is.
  {
    const MOVING = { imageUrl: BUCKET + "puzzles%2Fphuzzles-official%2Fd.gif?alt=media&token=t-1", thumbnailUrl: BUCKET + "thumbnails%2Fphuzzles-official%2Fd.jpg?alt=media&token=t-2",
      mediaType: "gif", difficulty: "EASY", senderId: "phuzzles-official", receiverId: "__potd__", isPublic: true, isPotd: true, sentAt: Date.now() - 60000, potdAt: Date.now() - 60000, message: "A note." };
    const { thumbnailUrl, ...NO_STILL } = MOVING;
    for (const [page, url] of [["widget", "/embed/"], ["mini app", "/mini/"]])
      for (const [what, still, scen, want] of [
        ["moves", false, { doc: MOVING }, "d.gif"],
        ["is shown still to someone who asks for less motion, and the GIF is never fetched", true, { doc: MOVING }, "d.jpg"],
        ["still plays, moving, when its still copy does not arrive", true, { doc: MOVING, lost: "d.jpg" }, "d.gif"],
        ["still plays, moving, when it has no still copy", true, { doc: NO_STILL }, "d.gif"],
      ]) job(async () => {
        const v = await open(browser, { scen: { auth: "ok", ...scen }, still });
        await v.p.goto("https://phuzzles.app" + url, { waitUntil: "load" });
        await v.p.waitForSelector("#board .tile", { timeout: 5000 }).catch(() => {});
        await v.p.waitForTimeout(300);
        const pic = await v.p.evaluate(() => { const t = document.querySelector("#board .tile"); return t ? getComputedStyle(t).backgroundImage : "no board"; });
        const asked = v.seen.storage.some((u) => u.includes("d.gif"));
        check(`moving daily in the ${page}: ${what}`, pic.includes(want) && asked === (want === "d.gif"), { pic, storage: v.seen.storage.map((u) => u.slice(-32)) });
        noErrors.push(...v.seen.errors);
        await v.ctx.close();
      });
  }
  job(async () => {
    const { ctx, p, seen } = await open(browser, { scen: { auth: "ok", doc: link(ANDROID) } });
    await p.goto("https://phuzzles.app/puzzle/HarnessDoc123", { waitUntil: "load" });
    await p.waitForTimeout(1500);
    let cls = "";
    for (let i = 0; i < 12; i++) { await p.keyboard.press("Tab"); cls = await p.evaluate(() => document.activeElement?.className || ""); if (cls.includes("tile")) break; }
    await p.keyboard.press("Enter"); await p.keyboard.press("Tab"); await p.keyboard.press("Enter");
    await p.waitForTimeout(400);
    const moves = await p.textContent("#moves");
    check("keyboard: Tab to a tile, Enter, Tab, Enter swaps", moves === "1 swap", { cls, moves });
    noErrors.push(...seen.errors);
    await ctx.close();
  });
  // The pages the stores and posts link to, at phone width; the policy's promises; files that must not be served.
  job(async () => {
    const { ctx, p, seen } = await open(browser, { realSdk: true });
    const bad = {};
    for (const path of ["/", "/privacy", "/terms", "/child-safety", "/delete-account", "/request-data-deletion", "/reset-password", "/get/", "/today/", "/mini/", "/p/poster/",
      "/make/", "/es/make/", "/fr/make/", "/de/make/", "/pt/make/", "/ja/make/", "/imessage-picture-puzzle", "/digital-valentine-card", "/hidden-message-puzzle"]) {
      const r = await p.goto("https://phuzzles.app" + path, { waitUntil: "load" }).catch(() => null);
      await p.waitForTimeout(300);
      const wide = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1).catch(() => null);
      if (!r || r.status() !== 200 || wide !== false) bad[path] = { status: r && r.status(), wide };
    }
    check("pages: each answers 200 with no sideways scroll at 390 px", Object.keys(bad).length === 0, bad);
    await p.goto("https://phuzzles.app/privacy", { waitUntil: "load" });
    const items = await p.evaluate(() => [...document.querySelectorAll("li")].map((li) => li.textContent.trim()));
    check("privacy: no promise to delete \"all associated data\"", !items.some((t) => /all associated data/i.test(t)), items.filter((t) => /delete/i.test(t)));
    check("privacy: names Google Cloud Vision, which checks public photos", items.some((t) => t.startsWith("Google Cloud Vision:")), null);
    const served = {};
    for (const path of ["/DISTRIBUTION_KIT.md", "/IOS_LAUNCH_CHECKLIST.md", "/robots.txt"]) served[path] = (await p.goto("https://phuzzles.app" + path).catch(() => null))?.status() ?? null;
    check("the old planning docs are not served (robots.txt is)", served["/DISTRIBUTION_KIT.md"] === 404 && served["/IOS_LAUNCH_CHECKLIST.md"] === 404 && served["/robots.txt"] === 200, served);
    noErrors.push(...seen.errors);
    await ctx.close();
  });
  // A page in Spanish sends people to the Spanish maker. On 2026-12-28 thirteen translated pages sent them to the English one.
  {
    const wrong = ["es", "fr", "pt", "de", "ja"].flatMap((l) => readdirSync(join(ROOT, l)).filter((f) => f.endsWith(".html"))
      .filter((f) => /href="(https:\/\/phuzzles\.app)?\/make\//.test(readFileSync(join(ROOT, l, f), "utf8"))).map((f) => `${l}/${f}`));
    check("translated pages link to the maker in their own language", wrong.length === 0, wrong);
  }
  // Facebook reads og:url as a page's real address: it follows it and files the share there. On the two pages a
  // shared puzzle link lands on, that tag named the address WITHOUT the puzzle id, so a card shared there would
  // have opened "no puzzle here". With no og:url, the address that was shared, id and all, is the real one.
  for (const f of ["solve/index.html", "puzzle/index.html"]) {
    const h = readFileSync(join(ROOT, f), "utf8");
    check(`${f}: no og:url that drops the puzzle id`, !/property="og:url"/.test(h), (h.match(/<meta property="og:url"[^>]*>/) || [null])[0]);
    check(`${f}: the share card promises nothing a puzzle may not hold`, /property="og:description"/.test(h) && !/hidden message/i.test(h), null);
  }
  // Apple's own install bar (Safari on an iPhone) belongs on the pages people read, never where someone is mid-puzzle.
  const bars = (f) => (readFileSync(join(ROOT, f), "utf8").match(/<meta name="apple-itunes-app" content="app-id=6766833614" \/>/g) || []).length;
  const READ = readFileSync(join(ROOT, "sitemap.xml"), "utf8").match(/<loc>[^<]+/g).map((l) => l.slice(5).replace("https://phuzzles.app/", ""))
    .filter((u) => u === "" || /^(..\/)?(make\/)?$/.test(u) || /(puzzle|rompecabezas|quebra-cabeca|valentine-card)$/.test(u))
    .map((u) => (u === "" || u.endsWith("/") ? u + "index.html" : u + ".html"));
  const PLAY = ["404.html", "solve/index.html", "puzzle/index.html", "today/index.html", "mini/index.html", "embed/index.html", "widget/index.html"];
  check(`install bar: once on each of the ${READ.length} pages people read`, READ.length > 30 && READ.every((f) => bars(f) === 1), READ.filter((f) => bars(f) !== 1));
  check("install bar: never on a page where someone is playing", PLAY.every((f) => bars(f) === 0), PLAY.filter((f) => bars(f) !== 0));
  // The line under a finished link offers the app for the one thing the browser cannot do: tell its maker it was solved.
  // It is only true while linkSolved strips "web:" from the sender (PhuzzlesApp functions, 2026-12-28).
  const untold = ["", "es", "fr", "de", "pt", "ja"].filter((l) => {
    const h = readFileSync(join(ROOT, l, "make/index.html"), "utf8"), p = (h.match(/<p id="mk-tell"[\s\S]*?<\/p>/) || [""])[0], tag = "make_done" + (l ? "_" + l : "");
    return !(p.includes(`?ct=${tag}&amp;mt=8"`) && p.includes(`utm_medium%3D${tag}"`) && /Google/.test(p));
  });
  check("maker: a finished link offers both stores, tagged, in six languages", untold.length === 0, untold);
  await Promise.all(Array.from({ length: Number(process.env.AT_ONCE) || 5 }, async () => { while (jobs.length) await jobs.shift()(); }));
  check("no page errors anywhere", noErrors.length === 0, noErrors);
} finally {
  await browser.close();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
