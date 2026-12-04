// Media library journey (with serve-with-mock-r2.mjs running on :3105).
// Usage: node tests/browser/media-library.cjs http://127.0.0.1:3105 <shots> <files>
// <files>: منجم السكري.jpg، رحلة الحديد.mp4، ورقة عمل.pdf، capital.jpg، bad.svg،
// tool.exe، fake-photo.png (any small samples with these names).
// It uploads (progress, bad files), describes, protects a used file, deletes an unused one; student access;
// desktop and phone; console errors.
const { chromium } = require("playwright");
const BASE = process.argv[2], OUT = process.argv[3], FILES = process.argv[4];
const res = [];
const ok = (n, c, x = "") => res.push(`${c ? "PASS" : "FAIL"}  ${n}${x !== "" ? "  — " + x : ""}`);
const fs = require("fs");
const MIME = { jpg: "image/jpeg", mp4: "video/mp4", pdf: "application/pdf", svg: "image/svg+xml", png: "image/png", exe: "application/x-msdownload" };
const f = (n) => ({ name: n, mimeType: MIME[n.split(".").pop()], buffer: fs.readFileSync(`${FILES}/${n}`) });
(async () => {
  const b = await chromium.launch({ proxy: { server: process.env.HTTPS_PROXY || "http://127.0.0.1:9", bypass: "127.0.0.1,localhost" } });
  const errs = [];
  const watch = (p) => {
    p.on("pageerror", (e) => errs.push(String(e)));
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource|net::|tiles|arcgis|openfreemap|amazonaws/.test(m.text()) && errs.push(m.text()));
  };
  const signIn = async (ctx, email, pw) => {
    const r = await ctx.request.post(BASE + "/api/auth/login", { data: { email, password: pw }, headers: { Origin: BASE } });
    return r.ok();
  };
  // ---------------- desktop admin
  const c = await b.newContext({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 2 });
  const p = await c.newPage(); watch(p);
  ok("admin signs in", await signIn(c, "admin@lamis.test", "Admin-pass-2026"));
  await p.goto(BASE + "/admin", { waitUntil: "networkidle" });
  await p.getByRole("button", { name: "مكتبة الوسائط" }).click();
  await p.getByRole("heading", { name: "مكتبة الوسائط" }).waitFor();
  ok("library tab opens", true);
  ok("storage shows R2", (await p.locator(".ml-driver").innerText()).includes("R2"));
  ok("empty state", await p.getByText("لم تُرفع أي ملفات بعد.").isVisible());
  await p.screenshot({ path: `${OUT}/ml-empty-desktop.png` });

  // Bad files are stopped before upload (type) — a fake photo is refused by the server.
  await p.locator(".ml-hidden-input").setInputFiles([f("bad.svg"), f("tool.exe"), f("fake-photo.png")]);
  const rows = p.locator(".ml-queue li");
  ok("three files queued", (await rows.count()) === 3);
  ok("svg and exe refused in the browser", (await p.locator('.ml-queue li[data-state="error"]').count()) === 2);
  const uploadBtn = p.getByRole("button", { name: /رفع الملفات/ });
  ok("upload disabled until rights confirmed", await uploadBtn.isDisabled());
  await p.getByLabel(/أؤكد أن الملفات تعليمية/).check();
  await uploadBtn.click();
  await p.locator('.ml-queue li[data-state="error"]').nth(2).waitFor({ timeout: 10000 });
  const fakeMsg = await p.locator(".ml-queue li").filter({ hasText: "fake-photo.png" }).innerText();
  ok("fake photo refused by the server", /لا يطابق|غير مسموح/.test(fakeMsg), fakeMsg.replace(/\s+/g, " ").slice(0, 80));
  await p.getByRole("button", { name: "مسح القائمة" }).click();

  // Real files with batch details; slow upload to see progress bars.
  await p.locator(".ml-hidden-input").setInputFiles([f("منجم السكري.jpg"), f("رحلة الحديد.mp4"), f("ورقة عمل.pdf"), f("capital.jpg")]);
  await p.locator(".ml-batch select").nth(1).selectOption("lesson-1");
  await p.getByLabel("مصدر الوسائط").fill("ملفات رحلات المنصة");
  await p.getByLabel("حقوق الاستخدام").fill("استخدام تعليمي داخل المنصة");
  const cdp = await c.newCDPSession(p);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 20, downloadThroughput: 5e6, uploadThroughput: 400 * 1024 });
  await p.getByRole("button", { name: /رفع الملفات/ }).click();
  await p.locator(".ml-queue progress").first().waitFor({ timeout: 15000 });
  await p.waitForTimeout(1500);
  ok("progress bar while uploading", (await p.locator(".ml-queue progress").count()) === 1);
  await p.screenshot({ path: `${OUT}/ml-uploading-desktop.png` });
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await p.waitForFunction(() => document.querySelectorAll('.ml-queue li[data-state="done"]').length === 4, null, { timeout: 60000 }).catch(() => {});
  ok("four files uploaded", (await p.locator('.ml-queue li[data-state="done"]').count()) === 4);
  await p.waitForFunction(() => document.querySelectorAll(".ml-card").length === 4, null, { timeout: 10000 }).catch(() => {});
  ok("four cards in the grid", (await p.locator(".ml-card").count()) === 4);
  const imgOk = await p.evaluate(async () => { const im = [...document.querySelectorAll(".ml-card img")]; await Promise.all(im.map((i) => i.decode().catch(() => {}))); return im.length === 2 && im.every((i) => i.naturalWidth > 0); });
  ok("image previews load from the private store", imgOk);
  ok("batch lesson applied", (await p.locator(".ml-card .ml-meta").first().innerText()).length > 0 && (await p.locator(".ml-card", { hasText: "منجم السكري" }).innerText()).includes("الخامات") || (await p.locator(".ml-card", { hasText: "منجم السكري" }).innerText()).includes("الثروة"));
  ok("missing alt text is flagged", (await p.locator(".ml-card", { hasText: "منجم السكري" }).getByText("بلا نص بديل").count()) === 1);
  await p.screenshot({ path: `${OUT}/ml-library-desktop.png`, fullPage: true });

  // Filters and search.
  await p.getByRole("button", { name: /^فيديو/ }).click();
  ok("filter: video", (await p.locator(".ml-card").count()) === 1);
  await p.getByRole("button", { name: /^الكل/ }).click();
  await p.getByRole("searchbox").fill("ورقة");
  ok("search by name", (await p.locator(".ml-card").count()) === 1);
  await p.getByRole("searchbox").fill("");

  // Describe the photo: alt text.
  await p.getByRole("button", { name: "تعديل بيانات منجم السكري" }).click();
  const dlg = p.locator("dialog[open]");
  await dlg.getByLabel(/النص البديل/).fill("منجم السكري المكشوف في الصحراء الشرقية");
  await dlg.getByLabel("الوصف").fill("صورة لمنجم ذهب مكشوف تُستخدم في درس الثروة المعدنية.");
  await p.screenshot({ path: `${OUT}/ml-edit-desktop.png` });
  await dlg.getByRole("button", { name: "حفظ البيانات" }).click();
  await dlg.waitFor({ state: "detached" });
  ok("alt text saved", (await p.locator(".ml-card", { hasText: "منجم السكري" }).getByText("بلا نص بديل").count()) === 0);

  // A lesson that uses the video and the photo (published, student's year).
  const lib = await (await c.request.get(BASE + "/api/admin/media")).json();
  const byTitle = (t) => lib.media.find((m) => m.title.includes(t));
  const vid = byTitle("رحلة الحديد"), pic = byTitle("منجم السكري"), pdf = byTitle("ورقة عمل"), cap = byTitle("capital");
  const me = await (await c.request.get(BASE + "/api/auth/me")).json();
  const put = (path, data) => c.request.put(BASE + path, { data, headers: { Origin: BASE, "X-CSRF-Token": me.csrfToken } });
  const post = (path, data) => c.request.post(BASE + path, { data, headers: { Origin: BASE, "X-CSRF-Token": me.csrfToken } });
  await put("/api/admin/nodes/egypt-treasures", { status: "published" });
  const lessonContent = { reviewRequired: false, intro: "درس تجريبي لعرض الوسائط", objectives: ["اختبار"], sources: [{ id: "s1", title: "مصدر اختبار", text: "نص مصدر اختبار محلي", approved: true }],
    resources: [{ id: "gold", label: "الذهب", kind: "mineral", description: "منجم السكري", locations: [{ id: "sukari", name: "منجم السكري", lat: 24.95, lng: 34.7 }], media: { image: pic.url, video: vid.url } }],
    questions: [{ id: "q1", type: "choice", prompt: "أين منجم السكري؟", options: ["الصحراء الشرقية", "سيناء"], answer: "الصحراء الشرقية", hint: "شرق النيل", explanation: "الصحراء الشرقية" }] };
  const created = await post("/api/admin/nodes", { id: "media-demo", parentId: "egypt-treasures", kind: "lesson", title: "درس وسائط تجريبي", status: "published", order: 9, content: lessonContent });
  ok("test lesson published (local DB only)", created.ok(), String(created.status()));
  await p.getByRole("button", { name: "تحديث" }).click();
  await p.waitForTimeout(800);
  ok("used-in shown", (await p.locator(".ml-card", { hasText: "رحلة الحديد" }).getByText(/مستخدم في 1/).count()) === 1);

  // Deleting a used file is blocked; an unused one is deleted after confirming.
  await p.getByRole("button", { name: "حذف رحلة الحديد" }).click();
  ok("used file: delete blocked with lessons listed", await p.locator("dialog[open]").getByText("درس وسائط تجريبي").isVisible());
  await p.screenshot({ path: `${OUT}/ml-delete-blocked-desktop.png` });
  await p.locator("dialog[open]").getByRole("button", { name: "حسنًا" }).click();
  await p.getByRole("button", { name: `حذف ${cap.title}` }).click();
  await p.screenshot({ path: `${OUT}/ml-delete-confirm-desktop.png` });
  await p.locator("dialog[open]").getByRole("button", { name: /حذف نهائيًا/ }).click();
  await p.locator("dialog[open]").waitFor({ state: "detached" });
  await p.waitForTimeout(600);
  ok("unused file deleted", (await p.locator(".ml-card").count()) === 3);
  ok("deleted file is gone", (await c.request.get(BASE + cap.url)).status() === 404);

  // Video Range request from the browser (progressive playback).
  const range = await c.request.get(BASE + vid.url, { headers: { Range: "bytes=0-1023" } });
  ok("video served in ranges (206)", range.status() === 206 && range.headers()["content-range"]?.startsWith("bytes 0-1023/"));

  // Picker: reuse a library file in a lesson field.
  await p.reload({ waitUntil: "networkidle" });
  await p.locator(".cms-node-list button", { hasText: "درس وسائط تجريبي" }).first().click();
  await p.waitForTimeout(600);
  const pickBtn = p.getByRole("button", { name: "من مكتبة الوسائط" }).first();
  if (await pickBtn.isVisible().catch(() => false)) {
    await pickBtn.click();
    await p.locator("dialog[open] .ml-pick button").first().waitFor({ timeout: 5000 }).catch(() => {});
    ok("picker lists library images", (await p.locator("dialog[open] .ml-pick button").count()) >= 1);
    await p.screenshot({ path: `${OUT}/ml-picker-desktop.png` });
    await p.locator("dialog[open] .ml-pick button").first().click();
    ok("picked file fills the field", await p.evaluate(() => [...document.querySelectorAll("input")].some((i) => i.value.startsWith("/api/media/"))));
  } else ok("picker button visible in the lesson editor", false);

  // ---------------- student
  const sc = await b.newContext({ viewport: { width: 1366, height: 900 } });
  const sp = await sc.newPage(); watch(sp);
  ok("student signs in", await signIn(sc, "student@lamis.test", "Student-pass-2026"));
  ok("student reads media of a published lesson", (await sc.request.get(BASE + pic.url)).status() === 200);
  ok("student cannot read an unlinked file (PDF)", (await sc.request.get(BASE + pdf.url)).status() === 403);
  ok("student cannot open the library API", (await sc.request.get(BASE + "/api/admin/media")).status() === 403);
  const up = await sc.request.post(BASE + "/api/admin/media", { headers: { Origin: BASE, "Content-Type": "image/png" }, data: Buffer.from("x") });
  ok("student cannot upload", up.status() === 403);
  // Unpublish: the student loses access at once.
  await put("/api/admin/nodes/media-demo", { status: "draft" });
  ok("unpublished lesson's media closed to the student", (await sc.request.get(BASE + pic.url, { headers: { "Cache-Control": "no-cache" } })).status() === 403);
  await put("/api/admin/nodes/media-demo", { status: "published" });

  // ---------------- phone
  const m = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const mp = await m.newPage(); watch(mp);
  await signIn(m, "admin@lamis.test", "Admin-pass-2026");
  await mp.goto(BASE + "/admin", { waitUntil: "networkidle" });
  await mp.getByRole("button", { name: "مكتبة الوسائط" }).click();
  await mp.locator(".ml-card").first().waitFor();
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok("phone: no sideways scroll", overflow <= 1, `overflow=${overflow}`);
  await mp.screenshot({ path: `${OUT}/ml-library-mobile.png`, fullPage: true });
  await mp.locator(".ml-hidden-input").setInputFiles([f("منجم السكري.jpg"), f("bad.svg")]);
  await mp.locator(".ml-batch").scrollIntoViewIfNeeded();
  await mp.screenshot({ path: `${OUT}/ml-upload-mobile.png` });
  await mp.getByRole("button", { name: "تعديل بيانات منجم السكري" }).first().click();
  await mp.screenshot({ path: `${OUT}/ml-edit-mobile.png` });
  const dw = await mp.locator("dialog[open]").boundingBox();
  ok("phone: edit dialog fits the screen", dw && dw.width <= 391);
  await m.close();

  ok("no console errors", errs.length === 0, errs.join(" | ").slice(0, 300));
  await b.close();
  console.log(res.join("\n"));
  console.log(`\n${res.filter((r) => r.startsWith("PASS")).length}/${res.length} PASS`);
})();
