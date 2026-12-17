import {
  createHash,
  createHmac,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
const endpoint =
  "https://script.google.com/macros/s/AKfycbwcpRlC7x5nxaYSROhRD87NtOnyclkal-hmyNjuF_Xu7FKaPVmRcvruIyGGBJYGpbxS/exec";
function derive(label) {
  const secret = process.env.AEROVHYN_DRIVE_SECRET;
  if (!secret || secret.length !== 64) throw Error("Missing production secret");
  return createHash("sha256")
    .update(label + ":" + secret)
    .digest();
}
function seal(data) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", derive("workspace"), iv);
  const bytes = Buffer.concat([
    cipher.update(JSON.stringify(data)),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString("base64");
}
function open(value) {
  const raw = Buffer.from(value, "base64");
  const cipher = createDecipheriv(
    "aes-256-gcm",
    derive("workspace"),
    raw.subarray(0, 12),
  );
  cipher.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([cipher.update(raw.subarray(28)), cipher.final()]).toString(),
  );
}
export async function send(op, fields = {}) {
  const payload = JSON.stringify({
    op,
    ...fields,
    nonce: randomBytes(16).toString("hex"),
    stamp: Date.now(),
  });
  const signature = createHmac("sha256", derive("drive").toString("hex"))
    .update(payload)
    .digest("base64");
  const r = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payload, signature }),
    signal: AbortSignal.timeout(24000),
  });
  const value = await r.json();
  if (!r.ok || value.ok !== true) throw Error("Drive request failed");
  return value;
}
export async function snapshot() {
  const state = await send("read");
  return { etag: state.etag, records: state.etag ? open(state.data) : null };
}
export function commit(records, expected, changed) {
  const parts = {};
  for (const [name, key] of Object.entries(records["workspace.json"].files)) {
    if (!records[key]) throw Error("Missing assignment");
    if (changed.has(key)) parts[name] = seal(records[key]);
  }
  return send("commit", { expected, data: seal(records), parts });
}
// Stage individual assignment edits in memory. A single compare-and-swap publishes the encrypted snapshot.
let cached, pending,
  until = 0, generation = 0;
async function cachedSnapshot() {
  if (cached && Date.now() < until) return structuredClone(cached);
  if (!pending) {
    const started = generation;
    const request = snapshot().then(value => {
      if (started === generation) {
        cached = structuredClone(value);
        until = Date.now() + 2000;
      }
      return value;
    }).finally(() => { if (pending === request) pending = undefined; });
    pending = request;
  }
  return structuredClone(await pending);
}
export function driveStore() {
  let state;
  const changed = new Set();
  return {
    async getWithMetadata(k) {
      state = await cachedSnapshot();
      if (!state.records?.[k]) throw Error("Drive database unavailable");
      return { data: structuredClone(state.records[k]), etag: state.etag };
    },
    async get(k) {
      return structuredClone(state.records[k]);
    },
    async setJSON(k, v, opts) {
      state.records[k] = v;
      changed.add(k);
      if (k !== "workspace.json") return { modified: true };
      const live = new Set(Object.values(v.files));
      for (const key of Object.keys(state.records))
        if (key.startsWith("assignments/") && !live.has(key))
          delete state.records[key];
      const result = await commit(state.records, opts.onlyIfMatch, changed);
      generation++;
      cached = undefined;
      pending = undefined;
      until = 0;

      return result;
    },
    async delete(k) {
      delete state.records[k];
    },
  };
}
