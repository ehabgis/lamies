// Counts what the Turso test runs actually cost, from the server's own
// numbers: every /v2/pipeline response reports rows_read and rows_written
// (the units Turso's free plan is measured in). Wraps global fetch; reads only
// response bodies, never request headers, so no credential is touched.
export function installMeter() {
  const totals = { requests: 0, rowsRead: 0, rowsWritten: 0 };
  const orig = globalThis.fetch;
  const walk = (v) => {
    if (!v || typeof v !== "object") return;
    if (Number.isFinite(v.rows_read)) totals.rowsRead += v.rows_read;
    if (Number.isFinite(v.rows_written)) totals.rowsWritten += v.rows_written;
    for (const k of Object.keys(v)) if (k !== "rows" && k !== "cols") walk(v[k]);
  };
  globalThis.fetch = async (input, init) => {
    const res = await orig(input, init);
    try {
      const url = typeof input === "string" ? input : input.url;
      if (/\/v[23]\/pipeline$/.test(new URL(url).pathname)) {
        totals.requests += 1;
        walk(await res.clone().json());
      }
    } catch {}
    return res;
  };
  return { totals, uninstall: () => (globalThis.fetch = orig) };
}
