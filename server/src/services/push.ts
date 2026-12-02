// Pop-up notifications on computers and phones (Web Push).
// Messages are encrypted end to end between the server and the device.
// Keys are created once and kept in the database, unless set with VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY.

import webpush from "web-push";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { env } from "../env.js";

let ready: Promise<{ publicKey: string }> | null = null;

async function loadKeys() {
  let pub = process.env.VAPID_PUBLIC_KEY;
  let priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) {
    const row = await db.query.appSettings.findFirst({ where: eq(schema.appSettings.key, "vapid") });
    if (row) {
      ({ publicKey: pub, privateKey: priv } = row.value as { publicKey: string; privateKey: string });
    } else {
      const keys = webpush.generateVAPIDKeys();
      await db.insert(schema.appSettings).values({ key: "vapid", value: keys }).onConflictDoNothing();
      const saved = await db.query.appSettings.findFirst({ where: eq(schema.appSettings.key, "vapid") });
      ({ publicKey: pub, privateKey: priv } = saved!.value as { publicKey: string; privateKey: string });
    }
  }
  const subject = process.env.VAPID_SUBJECT ?? (env.APP_URL.startsWith("https") ? env.APP_URL : "mailto:portal@example.com");
  webpush.setVapidDetails(subject, pub!, priv!);
  return { publicKey: pub! };
}

export function pushKeys() {
  ready ??= loadKeys();
  return ready;
}

export type PushMessage = { title: string; body?: string | null; link?: string | null; tag?: string };

export async function sendPush(userIds: string[], msg: PushMessage) {
  if (!userIds.length) return { sent: 0 };
  await pushKeys();
  const subs = await db.select().from(schema.pushSubscriptions).where(inArray(schema.pushSubscriptions.userId, userIds));
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ title: msg.title, body: msg.body ?? "", link: msg.link ?? "/", tag: msg.tag }),
          { TTL: 60 * 60 * 24, urgency: "high" },
        );
        sent++;
        await db.update(schema.pushSubscriptions).set({ lastUsedAt: new Date() }).where(eq(schema.pushSubscriptions.id, s.id));
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        // The device unsubscribed or the browser data was cleared: forget it.
        if (code === 404 || code === 410) await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.id, s.id));
        else if (env.NODE_ENV !== "test") console.error("Push failed", code ?? (e as Error).message);
      }
    }),
  );
  return { sent, devices: subs.length };
}
