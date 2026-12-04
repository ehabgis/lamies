// One gate for every call to the language model (M6, 2026-11-13).
//
// The providers (aiProvider.mjs, tutorProvider.mjs) refuse to call Cloudflare
// or OpenAI without a ticket from here, so no route — today's or a future one —
// can reach the model around these limits:
//   - per account: requests per minute (memory) and per day (SQLite);
//   - visitors: one shared pool per minute and per day, so a new tab id
//     (x-help-session) gives no new allowance; plus a small per-tab limit;
//   - concurrency: one request at a time per account / tab, a few in all;
//   - the whole project: a daily ceiling in Cloudflare «neurons», reserved
//     before the call (conservative estimate) and settled with the usage the
//     provider reports, inside one SQLite transaction, so parallel requests
//     cannot pass it together.
// Only counts are stored (ai_usage): never questions, answers or keys.
// The daily counts live in the database (store.mjs): they survive a restart
// when it does (Turso, or a persistent SQLite file).

const DAY_MS = 86400000;
const intEnv = (v, d) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : d;
};

// Cloudflare Workers AI prices models in neurons per million tokens
// (developers.cloudflare.com/workers-ai/platform/pricing). Unknown models use
// the 70B prices, the highest of these, so the estimate stays on the safe side.
export const NEURONS_PER_M = {
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast": { in: 26668, out: 204805 },
};
const FALLBACK_RATE = { in: 26668, out: 204805 };

export function limitsFromEnv(env = process.env) {
  return {
    dailyNeurons: intEnv(env.AI_DAILY_NEURONS, 8000),
    visitorDailyNeurons: intEnv(env.AI_VISITOR_DAILY_NEURONS, 1000),
    studentDaily: intEnv(env.AI_STUDENT_DAILY, 15),
    staffDaily: intEnv(env.AI_STAFF_DAILY, 60),
    perMinute: intEnv(env.AI_PER_MINUTE, 5),
    visitorPerMinute: intEnv(env.AI_VISITOR_PER_MINUTE, 20),
    visitorTabPerMinute: intEnv(env.AI_VISITOR_TAB_PER_MINUTE, 3),
    maxConcurrent: intEnv(env.AI_MAX_CONCURRENT, 4),
    userConcurrent: intEnv(env.AI_USER_CONCURRENT, 1),
    timeoutMs: intEnv(env.AI_TIMEOUT_MS, 15000),
  };
}

/** Conservative neuron estimate: ~2 characters per token, all output tokens used. */
export function estimateNeurons({ model, inputChars, maxTokens }) {
  const rate = NEURONS_PER_M[model] || FALLBACK_RATE;
  return (Math.ceil(inputChars / 2) * rate.in + maxTokens * rate.out) / 1e6;
}
export function neuronsOf({ model, promptTokens, completionTokens }) {
  const rate = NEURONS_PER_M[model] || FALLBACK_RATE;
  return (promptTokens * rate.in + completionTokens * rate.out) / 1e6;
}

const MESSAGES = {
  minute: "المعلم المتصل يحتاج دقيقة قبل السؤال التالي. هذه معلومات من الدرس، ويمكنك متابعة الأسئلة والأنشطة.",
  busy: "المعلم المتصل يجيب سؤالًا آخر الآن. هذه معلومات من الدرس، وجرّب بعد لحظات.",
  account: "وصلت لعدد أسئلة المعلم المتصل اليوم. هذه معلومات من الدرس، ويمكنك متابعة الأسئلة والأنشطة، والعودة غدًا.",
  visitors: "المعلم المتصل للزوار وصل لحده اليوم. هذه معلومات من الدرس؛ سجّل الدخول بحسابك أو جرّب لاحقًا.",
  global: "المعلم المتصل وصل لحده اليومي. هذه معلومات من الدرس، ويمكنك متابعة الأسئلة والأنشطة.",
};
export const LIMIT_MESSAGES = MESSAGES;

export function createAiGuard({ db, limits = limitsFromEnv(), now = () => Date.now(), log = console.log } = {}) {
  // db: the async store (store.mjs); the ai_usage table is created by
  // schema.mjs (version 5). Without a store the daily counts stay in memory.
  const day = () => new Date(now()).toISOString().slice(0, 10);
  const GET = "SELECT requests, neurons FROM ai_usage WHERE day=? AND scope=? AND key=?";
  const ADD = "INSERT INTO ai_usage(day,scope,key,requests,neurons,errors) VALUES(?,?,?,?,?,?) ON CONFLICT(day,scope,key) DO UPDATE SET requests=requests+excluded.requests,neurons=neurons+excluded.neurons,errors=errors+excluded.errors";
  const memDaily = new Map(); // without a database (tests of single modules)
  // q: the store or a transaction handle.
  const read = async (q, scope, key) => {
    if (q) return (await q.get(GET, day(), scope, key)) || { requests: 0, neurons: 0 };
    return memDaily.get(`${day()}|${scope}|${key}`) || { requests: 0, neurons: 0 };
  };
  const write = async (q, scope, key, requests, neurons, errors = 0) => {
    if (q) return q.run(ADD, day(), scope, key, requests, neurons, errors);
    const k = `${day()}|${scope}|${key}`;
    const o = memDaily.get(k) || { requests: 0, neurons: 0 };
    memDaily.set(k, { requests: o.requests + requests, neurons: o.neurons + neurons });
  };
  // One transaction for the store; in memory the steps run without awaiting
  // anything in between, so they are atomic anyway.
  const atomically = async (fn) => {
    if (!db) return fn(null);
    return db.transaction(fn);
  };
  // Old days are removed once a day (counts only; nothing personal).
  let pruned = "";
  const prune = async () => {
    if (!db || pruned === day()) return;
    pruned = day();
    await db.run("DELETE FROM ai_usage WHERE day < ?", new Date(now() - 14 * DAY_MS).toISOString().slice(0, 10));
  };

  // Per-minute windows and in-flight counts (memory; bounded).
  const windows = new Map();
  const hit = (key, max) => {
    const t = now();
    let w = windows.get(key);
    if (!w || w.until <= t) {
      if (windows.size > 50000) for (const [k, v] of windows) if (v.until <= t) windows.delete(k);
      while (windows.size > 50000) windows.delete(windows.keys().next().value);
      w = { count: 0, until: t + 60000 };
      windows.set(key, w);
    }
    if (w.count >= max) return false;
    w.count += 1;
    return true;
  };
  const inFlight = new Map();
  let total = 0;

  /**
   * Ask to call the model. who: { user } (signed in) or { visitorTab }.
   * Resolves to { ok: true, ticket } or { ok: false, status: 429, reason, message }.
   */
  async function admit({ route, user, visitorTab, model, inputChars, maxTokens, clientSignal }) {
    const visitor = !user;
    const actor = visitor ? `t:${visitorTab || "none"}` : `u:${user.id}`;
    const staff = !visitor && ["super_admin", "content_admin", "teacher"].includes(user.role);
    const refuse = (reason) => {
      log(`[ai] route=${route} outcome=limited reason=${reason} who=${visitor ? "visitor" : staff ? "staff" : "student"}`);
      return { ok: false, status: 429, reason, message: MESSAGES[reason] };
    };
    // Concurrency and per-minute first, before anything is awaited, so two
    // parallel requests cannot both see a free slot.
    if (total >= limits.maxConcurrent || (inFlight.get(actor) || 0) >= limits.userConcurrent) return refuse("busy");
    if (visitor) {
      if (!hit(`vt:${actor}`, limits.visitorTabPerMinute) || !hit("vp:pool", limits.visitorPerMinute)) return refuse("minute");
    } else if (!hit(`m:${actor}`, limits.perMinute)) return refuse("minute");
    // Hold the slot now; give it back if the daily check refuses or fails.
    total += 1;
    inFlight.set(actor, (inFlight.get(actor) || 0) + 1);
    const release = () => {
      total -= 1;
      const left = (inFlight.get(actor) || 1) - 1;
      if (left) inFlight.set(actor, left);
      else inFlight.delete(actor);
    };
    // Daily, reserved atomically.
    const estimate = estimateNeurons({ model, inputChars, maxTokens });
    let refused = null;
    try {
      await prune();
      await atomically(async (tx) => {
        const all = await read(tx, "global", "");
        if (all.neurons + estimate > limits.dailyNeurons) refused = "global";
        else if (visitor && (await read(tx, "visitors", "")).neurons + estimate > limits.visitorDailyNeurons) refused = "visitors";
        else if (!visitor && (await read(tx, "account", actor)).requests >= (staff ? limits.staffDaily : limits.studentDaily)) refused = "account";
        if (!refused) {
          await write(tx, "global", "", 1, estimate);
          if (visitor) await write(tx, "visitors", "", 1, estimate);
          else await write(tx, "account", actor, 1, estimate);
        }
      });
    } catch (e) {
      release();
      throw e;
    }
    if (refused) {
      release();
      return refuse(refused);
    }

    const started = now();
    const signals = [AbortSignal.timeout(limits.timeoutMs)];
    if (clientSignal) signals.push(clientSignal);
    let done = false;
    const ticket = {
      signal: AbortSignal.any(signals),
      model,
      /** usage: { promptTokens, completionTokens } from the provider, or null. */
      async finish(usage, outcome = "ok") {
        if (done) return;
        done = true;
        release();
        // Settle the reservation with the reported usage (never below 0).
        const actual = usage && Number.isFinite(usage.promptTokens) && Number.isFinite(usage.completionTokens)
          ? neuronsOf({ model, ...usage })
          : estimate;
        const diff = actual - estimate;
        const errors = outcome === "ok" ? 0 : 1;
        if (diff || errors) {
          // The reservation stays counted when this write fails: on the safe side.
          try {
            await atomically(async (tx) => {
              await write(tx, "global", "", 0, diff, errors);
              if (visitor) await write(tx, "visitors", "", 0, diff, errors);
              else await write(tx, "account", actor, 0, diff, errors);
            });
          } catch (e) {
            log(`[ai] route=${route} settle-failed=${String(e?.code || e?.name || "error").slice(0, 40)}`);
          }
        }
        log(`[ai] route=${route} outcome=${outcome} who=${visitor ? "visitor" : staff ? "staff" : "student"} tokens=${usage ? `${usage.promptTokens}+${usage.completionTokens}` : "n/a"} neurons=${actual.toFixed(1)} ms=${now() - started}`);
      },
    };
    return { ok: true, ticket };
  }

  /** Today's totals for the admin page (no account ids). */
  async function today() {
    const d = day();
    const row = async (scope) => {
      if (!db) return read(null, scope, "");
      return db.get("SELECT COALESCE(SUM(requests),0) AS requests, COALESCE(SUM(neurons),0) AS neurons, COALESCE(SUM(errors),0) AS errors FROM ai_usage WHERE day=? AND scope=?", d, scope);
    };
    const accounts = db ? (await db.get("SELECT COUNT(*) AS n FROM ai_usage WHERE day=? AND scope='account'", d)).n : null;
    return { day: d, global: await row("global"), visitors: await row("visitors"), accounts, inFlight: total, limits };
  }

  return { admit, today, limits };
}
