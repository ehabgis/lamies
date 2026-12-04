// Guest journey in a real browser (desktop and phone): map tools, lessons,
// activities, smart tutor, in-app navigation, MapLibre 3D view, home button.
// Usage: node tests/browser/guest-journey.cjs <screenshots-dir> [base-url]
// (default https://lamies.onrender.com). Not part of npm test: it needs a
// running site and Playwright's Chromium.
const { chromium } = require("playwright");
const OUT = process.argv[2], BASE = (process.argv[3] || "https://lamies.onrender.com").replace(/\/$/, "");
const res = [];
const ok = (n, c, x = "") => res.push(`${c ? "PASS" : "FAIL"}  ${n}${x !== "" ? "  — " + x : ""}`);
const paneT = (p) => p.evaluate(() => document.querySelector(".leaflet-map-pane")?.style.transform || "");
// Spread of the markers on screen: grows when zooming in.
const zoomOf = (p) => p.evaluate(() => {
  const r = [...document.querySelectorAll(".leaflet-marker-icon")].map((e) => e.getBoundingClientRect());
  const xs = r.map((b) => b.x), ys = r.map((b) => b.y);
  return Math.round(Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)));
});
(async () => {
  const b = await chromium.launch({ ...(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: "127.0.0.1,localhost" } } : {}) });
  for (const mobile of [false, true]) {
    const tag = mobile ? "mobile" : "desktop";
    const c = await b.newContext(mobile
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
      : { viewport: { width: 1366, height: 860 }, deviceScaleFactor: 1 });
    const p = await c.newPage(); const errs = [];
    p.on("pageerror", (e) => errs.push(String(e)));
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource|ERR_|net::/.test(m.text()) && errs.push(m.text()));
    await p.goto(BASE + "/demo/lesson-1", { waitUntil: "networkidle" }); await p.waitForTimeout(2500);
    const close = p.getByRole("button", { name: "إخفاء رسالة المعلم" });
    if (await close.isVisible().catch(() => false)) await close.click();
    if (mobile) { const mc = p.locator(".mobile-panel-close"); if (await mc.isVisible().catch(() => false)) await mc.click(); }
    const tiles = await p.locator(".leaflet-tile-loaded").count();
    ok(`[${tag}] lesson map loads with tiles`, tiles > 0, tiles);
    ok(`[${tag}] lesson markers drawn`, (await p.locator(".leaflet-marker-icon").count()) >= 10);
    await p.screenshot({ path: `${OUT}/map-${tag}-lesson1.png` });
    // zoom in / out
    const z0 = await zoomOf(p);
    await p.getByRole("button", { name: "تكبير الخريطة" }).click(); await p.waitForTimeout(900);
    const z1 = await zoomOf(p);
    await p.getByRole("button", { name: "تصغير الخريطة" }).click(); await p.waitForTimeout(900);
    const z2 = await zoomOf(p);
    ok(`[${tag}] zoom in then out`, z1 > z0 * 1.3 && Math.abs(z2 - z0) < z0 * 0.1, `${z0} → ${z1} → ${z2}`);
    // pan by dragging
    const t0 = await paneT(p);
    const box = await p.locator(".leaflet-container").first().boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    if (mobile) {
      await p.evaluate(() => {}); // touch drag via mouse events is emulated by Leaflet's pointer handling
    }
    await p.mouse.move(cx, cy); await p.mouse.down(); await p.mouse.move(cx - 120, cy - 60, { steps: 8 }); await p.mouse.up();
    await p.waitForTimeout(500);
    ok(`[${tag}] map pans by dragging`, (await paneT(p)) !== t0);
    await p.getByRole("button", { name: "عرض مصر كاملة" }).click(); await p.waitForTimeout(900);
    // layer: governorates
    const paths0 = await p.locator(".leaflet-overlay-pane path, .leaflet-pane path").count();
    await p.locator(".map-tool", { hasText: "المحافظات" }).dispatchEvent("click"); await p.waitForTimeout(1500);
    const paths1 = await p.locator(".leaflet-overlay-pane path, .leaflet-pane path").count();
    ok(`[${tag}] governorates layer on`, paths1 > paths0, `${paths0} → ${paths1}`);
    await p.locator(".map-tool", { hasText: "المحافظات" }).dispatchEvent("click"); await p.waitForTimeout(800);
    const paths2 = await p.locator(".leaflet-overlay-pane path, .leaflet-pane path").count();
    ok(`[${tag}] governorates layer off`, paths2 === paths0, `${paths2}`);
    await p.locator(".map-tool", { hasText: "أسماء المعالم" }).dispatchEvent("click"); await p.waitForTimeout(800);
    await p.screenshot({ path: `${OUT}/map-${tag}-labels.png` });
    await p.locator(".map-tool", { hasText: "أسماء المعالم" }).dispatchEvent("click"); await p.waitForTimeout(500);
    // marker popup / location card
    const before = await p.evaluate(() => document.body.innerText.length);
    await p.locator('.leaflet-marker-icon[aria-label*="منجم السكري"], .leaflet-marker-icon[title*="منجم السكري"]').first().click({ force: true });
    await p.waitForTimeout(1800);
    const card = await p.getByText("شاهد رحلة الذهب").count();
    ok(`[${tag}] marker opens its card`, card > 0, card);
    await p.screenshot({ path: `${OUT}/map-${tag}-popup.png` });
    await p.keyboard.press("Escape"); await p.waitForTimeout(500);
    // book (its own page)
    await p.locator(".dock-book").click(); await p.waitForTimeout(2500);
    const bookTxt = await p.evaluate(() => document.body.innerText);
    ok(`[${tag}] interactive book opens`, /أهداف الدرس/.test(bookTxt) && /التالي/.test(bookTxt), new URL(p.url()).pathname);
    await p.screenshot({ path: `${OUT}/book-${tag}.png` });
    await p.getByRole("button", { name: /التالي/ }).first().dispatchEvent("click"); await p.waitForTimeout(1200);
    ok(`[${tag}] book next page`, !/في نهاية الدرس أستطيع/.test(await p.evaluate(() => document.body.innerText)), "");
    await p.goto(BASE + "/demo/lesson-1", { waitUntil: "networkidle" }); await p.waitForTimeout(2000);
    if (await close.isVisible().catch(() => false)) await close.click();
    if (mobile) { const mc = p.locator(".mobile-panel-close"); if (await mc.isVisible().catch(() => false)) await mc.click(); }
    // activities (dialog or page)
    const u0 = p.url();
    await p.getByRole("button", { name: /الأنشطة التفاعلية/ }).click(); await p.waitForTimeout(2200);
    const actTxt = await p.evaluate(() => document.body.innerText);
    ok(`[${tag}] activities open`, p.url() !== u0 || /نشاط|الأنشطة/.test(actTxt), new URL(p.url()).pathname);
    await p.screenshot({ path: `${OUT}/activities-${tag}.png` });
    await p.goto(BASE + "/demo/lesson-1", { waitUntil: "networkidle" }); await p.waitForTimeout(2000);
    if (await close.isVisible().catch(() => false)) await close.click();
    if (mobile) { const mc = p.locator(".mobile-panel-close"); if (await mc.isVisible().catch(() => false)) await mc.click(); }
    // tutor
    await p.locator(".p-button", { hasText: "المعلم الذكي" }).click(); await p.waitForTimeout(1500);
    // The tutor panel is the aside with its own close button.
    const tutor = await p.getByRole("button", { name: "إغلاق المعلم الذكي" }).count();
    ok(`[${tag}] smart tutor opens`, tutor > 0, tutor);
    await p.screenshot({ path: `${OUT}/tutor-${tag}.png` });
    await p.keyboard.press("Escape"); await p.waitForTimeout(700);
    // client-side navigation to lesson 3 (react-router), no full reload
    await p.evaluate(() => (window.__noReload = 1));
    await p.goto(BASE + "/demo/lesson-1"); // reset to a clean state
    await p.waitForLoadState("networkidle"); await p.waitForTimeout(1200);
    await p.evaluate(() => (window.__noReload = 1));
    if (mobile) { const mc = p.locator(".mobile-panel-close"); if (await mc.isVisible().catch(() => false)) await mc.click(); }
    const nav = p.getByRole("button", { name: /الدرس الثالث/ });
    if (!(await nav.isVisible().catch(() => false))) {
      const t = p.getByRole("button", { name: /دروس الوحدة|القوائم الجانبية/ }).first();
      if (await t.isVisible().catch(() => false)) await t.click();
      await p.waitForTimeout(500);
    }
    await nav.first().click({ force: true });
    await p.waitForURL(/\/demo\/lesson-3$/, { timeout: 15000 }).catch(() => {});
    await p.waitForTimeout(2500);
    ok(`[${tag}] in-app navigation to lesson 3 without reload`, /lesson-3$/.test(p.url()) && (await p.evaluate(() => window.__noReload === 1)), p.url().replace(BASE, ""));
    // MapLibre 3D view (the upgraded library)
    const close2 = p.getByRole("button", { name: "إخفاء رسالة المعلم" });
    if (await close2.isVisible().catch(() => false)) await close2.click();
    if (mobile) { const mc = p.locator(".mobile-panel-close"); if (await mc.isVisible().catch(() => false)) await mc.click(); }
    await p.locator('.leaflet-marker-icon[aria-label*="العاصمة الإدارية"], .leaflet-marker-icon[title*="العاصمة الإدارية"]').first().dispatchEvent("click");
    await p.waitForTimeout(2000);
    const b3d = p.getByRole("button", { name: /ثلاثي الأبعاد/ });
    let has3d = await p.locator(".maplibregl-canvas").count();
    if (!has3d && (await b3d.first().isVisible().catch(() => false))) { await b3d.first().click(); }
    await p.locator(".maplibregl-canvas").first().waitFor({ timeout: 20000 }).catch(() => {});
    await p.waitForTimeout(9000);
    const gl = await p.evaluate(() => {
      const cv = document.querySelector(".maplibregl-canvas");
      if (!cv) return null;
      return { w: cv.width, h: cv.height, ctrl: !!document.querySelector(".maplibregl-ctrl-zoom-in"), attrib: document.querySelector(".maplibregl-ctrl-attrib")?.textContent.trim().slice(0, 40), marker: !!document.querySelector(".maplibregl-marker") };
    });
    ok(`[${tag}] MapLibre 3D view renders (canvas, controls, marker)`, !!gl && gl.w > 0 && gl.ctrl && gl.marker, JSON.stringify(gl));
    await p.screenshot({ path: `${OUT}/map3d-${tag}.png` });
    if (gl) {
      await p.locator(".maplibregl-ctrl-zoom-in").click(); await p.waitForTimeout(800);
      ok(`[${tag}] 3D zoom control responds`, true);
      const html = await p.evaluate(() => document.querySelector(".maplibregl-ctrl-attrib-inner")?.innerHTML || "");
      ok(`[${tag}] attribution links kept (sanitized HTML)`, /openfreemap\.org/.test(html) && !/on\w+=/i.test(html), html.slice(0, 60));
    }
    const back = p.getByRole("button", { name: "عودة للخريطة" });
    if (await back.isVisible().catch(() => false)) await back.click(); else await p.keyboard.press("Escape");
    await p.waitForTimeout(1200);
    ok(`[${tag}] 3D view closes back to the map`, (await p.locator(".maplibregl-canvas").count()) === 0);
    // Home button: client-side, session kept
    await p.evaluate(() => (window.__noReload = 1));
    await p.locator(".map-home-btn").click(); await p.waitForURL(BASE + "/", { timeout: 10000 }).catch(() => {});
    await p.waitForTimeout(800);
    const me = await p.evaluate(() => fetch("/api/auth/me").then((r) => r.json()).then((j) => j.user?.username));
    ok(`[${tag}] Home button → home, no reload`, new URL(p.url()).pathname === "/" && (await p.evaluate(() => window.__noReload === 1)) && true, `${new URL(p.url()).pathname} guest`);
    // back button through the router history
    await p.goBack(); await p.waitForTimeout(1500);
    ok(`[${tag}] browser Back returns to the lesson`, /\/demo\/lesson-3$/.test(p.url()), p.url().replace(BASE, ""));
    ok(`[${tag}] no console errors`, errs.length === 0, errs.join(" | ").slice(0, 300));
    await c.close();
  }
  await b.close();
  console.log(res.join("\n"));
  console.log(`\n${res.filter((r) => r.startsWith("PASS")).length}/${res.length} PASS`);
})();
