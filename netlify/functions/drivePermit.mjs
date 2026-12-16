import { getStore } from "@netlify/blobs";
export default async function permit(req) {
  const deny = () => Response.json({ permit: false }, { status: 403 });
  try {
    if (req.method !== "POST") return deny();
    const { ticket, digest } = await req.json();
    if (!/^[a-f0-9]{64}$/.test(ticket) || typeof digest !== "string")
      return deny();
    const store = getStore({ name: "workspace", consistency: "strong" });
    const key = "permits/" + ticket;
    const rec = await store.getWithMetadata(key, { type: "json" });
    if (!rec || rec.data.digest !== digest || rec.data.until < Date.now())
      return deny();
    const used = await store.setJSON(
      key,
      { used: true },
      { onlyIfMatch: rec.etag },
    );
    return used.modified
      ? Response.json(
          { permit: true },
          { headers: { "Cache-Control": "no-store" } },
        )
      : deny();
  } catch {
    return deny();
  }
}
