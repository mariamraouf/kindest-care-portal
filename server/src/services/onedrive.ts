// Microsoft 365 / OneDrive connection through Microsoft Graph (app-only access).
// Files stay in OneDrive. The portal stores links and reads text when a document is added.
import { env } from "../env.js";

const configured = () => !!(env.MS_TENANT_ID && env.MS_CLIENT_ID && env.MS_CLIENT_SECRET && env.MS_DRIVE_USER);

let cached: { token: string; exp: number } | null = null;
async function token(): Promise<string> {
  if (cached && cached.exp > Date.now() + 60_000) return cached.token;
  const res = await fetch(`https://login.microsoftonline.com/${env.MS_TENANT_ID}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.MS_CLIENT_ID!,
      client_secret: env.MS_CLIENT_SECRET!,
      scope: "https://graph.microsoft.com/.default",
      grant_type: "client_credentials",
    }),
  });
  if (!res.ok) throw new Error(`Microsoft sign-in failed (${res.status})`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  cached = { token: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  return j.access_token;
}

async function graph(path: string, init: RequestInit = {}) {
  const res = await fetch(`https://graph.microsoft.com/v1.0${path}`, {
    ...init,
    headers: { authorization: `Bearer ${await token()}`, ...(init.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`OneDrive request failed (${res.status}) for ${path}`);
  return res;
}

const drive = () => `/users/${encodeURIComponent(env.MS_DRIVE_USER!)}/drive`;

export type DriveItem = { id: string; name: string; webUrl: string; folder?: unknown; file?: { mimeType: string }; lastModifiedDateTime: string };

export const oneDrive = {
  configured,
  async listFolder(folderPath: string): Promise<DriveItem[]> {
    const p = folderPath.replace(/^\/+|\/+$/g, "");
    const res = await graph(`${drive()}/root:/${encodeURI(p)}:/children?$top=200`);
    const j = (await res.json()) as { value: DriveItem[] };
    return j.value;
  },
  async download(itemId: string): Promise<Buffer> {
    const res = await graph(`${drive()}/items/${itemId}/content`);
    return Buffer.from(await res.arrayBuffer());
  },
  async rename(itemId: string, newName: string) {
    await graph(`${drive()}/items/${itemId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: newName }),
    });
  },
  async upload(folderPath: string, name: string, data: Buffer): Promise<DriveItem> {
    const p = `${folderPath.replace(/^\/+|\/+$/g, "")}/${name}`;
    const res = await graph(`${drive()}/root:/${encodeURI(p)}:/content`, { method: "PUT", body: new Uint8Array(data) });
    return (await res.json()) as DriveItem;
  },
};
