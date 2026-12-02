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

async function itemByPath(p: string): Promise<DriveItem | null> {
  try {
    const res = await graph(`${drive()}/root:/${encodeURI(p.replace(/^\/+|\/+$/g, ""))}`);
    return (await res.json()) as DriveItem;
  } catch {
    return null;
  }
}

/** Makes sure a folder path exists (creating each level as needed) and returns its id. */
async function ensureFolder(p: string): Promise<string> {
  const parts = p.replace(/^\/+|\/+$/g, "").split("/");
  let parentId: string | null = null;
  let sofar = "";
  for (const part of parts) {
    sofar = sofar ? `${sofar}/${part}` : part;
    const found = await itemByPath(sofar);
    if (found) {
      parentId = found.id;
      continue;
    }
    const url: string = parentId ? `${drive()}/items/${parentId}/children` : `${drive()}/root/children`;
    const res: Response = await graph(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: part, folder: {}, "@microsoft.graph.conflictBehavior": "replace" }),
    });
    parentId = ((await res.json()) as DriveItem).id;
  }
  return parentId!;
}

export const oneDrive = {
  configured,
  ensureFolder,
  /** Moves (and optionally renames) a file into a folder path; returns the moved item with its new link. */
  async move(itemId: string, folderPath: string, newName?: string): Promise<DriveItem> {
    const folderId = await ensureFolder(folderPath);
    const res = await graph(`${drive()}/items/${itemId}?@microsoft.graph.conflictBehavior=rename`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ parentReference: { id: folderId }, ...(newName ? { name: newName } : {}) }),
    });
    return (await res.json()) as DriveItem;
  },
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
