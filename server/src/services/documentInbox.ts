// OneDrive inbox: drop any document into "Kindest Care/Inbox" (from a phone, a scanner or email)
// and it's read, checked, filed under the right person, and added to the portal on its own.
// Anything it can't work out goes to "Inbox/Needs a look" with a task for the office.

import { db, schema } from "../db/index.js";
import { eq } from "drizzle-orm";
import { oneDrive } from "./onedrive.js";
import { readAndSuggest, saveChecked } from "./documentIntake.js";
import { suggestedFileName } from "./documents.js";
import { ensureTask, notifyRoles } from "./notify.js";
import { ESCALATION_ROLES } from "../auth/permissions.js";

export const INBOX = "Kindest Care/Inbox";
export const NEEDS_LOOK = "Kindest Care/Inbox/Needs a look";

export async function runDocumentInbox(limit = 20) {
  if (!oneDrive.configured()) return { skipped: "OneDrive isn't connected" };
  await oneDrive.ensureFolder(NEEDS_LOOK);
  const items = (await oneDrive.listFolder(INBOX)).filter((i) => i.file).slice(0, limit);
  let added = 0;
  let needsLook = 0;
  for (const item of items) {
    try {
      const data = await oneDrive.download(item.id);
      const { extracted, suggestion } = await readAndSuggest(item.name, data, { userId: "system" });
      const type = suggestion.typeCode ? await db.query.documentTypes.findFirst({ where: eq(schema.documentTypes.code, suggestion.typeCode) }) : null;
      if (!type || !suggestion.personId || !suggestion.personKind) {
        const moved = await oneDrive.move(item.id, NEEDS_LOOK);
        await ensureTask({
          sourceKey: `inbox:${item.id}`,
          title: `Couldn't tell whose document "${item.name}" is`,
          description: `It's in OneDrive under ${NEEDS_LOOK}. Open it and add it in Documents by hand: ${moved.webUrl}`,
          tag: "Compliance",
          priority: "HIGH",
          link: "/documents",
        });
        needsLook++;
        continue;
      }
      const isClient = suggestion.personKind === "CLIENT";
      const client = isClient ? await db.query.clients.findFirst({ where: eq(schema.clients.id, suggestion.personId) }) : null;
      const staff = !isClient ? await db.query.staff.findFirst({ where: eq(schema.staff.id, suggestion.personId) }) : null;
      const ext = (item.name.match(/\.[a-z0-9]+$/i)?.[0] ?? ".pdf").toLowerCase();
      const name = suggestedFileName({
        personKind: suggestion.personKind,
        clientCode: client?.code,
        staffName: staff ? { first: staff.firstName, last: staff.lastName } : null,
        typeCode: type.code,
        date: suggestion.issueDate ?? suggestion.expiryDate,
        ext,
      });
      const folder = isClient ? `Kindest Care/Clients/${client!.code}` : `Kindest Care/Staff/${staff!.lastName}, ${staff!.firstName}`;
      const moved = await oneDrive.move(item.id, folder, name);
      const { document, result } = await saveChecked(
        {
          typeId: type.id,
          clientId: isClient ? suggestion.personId : null,
          staffId: isClient ? null : suggestion.personId,
          issueDate: suggestion.issueDate,
          expiryDate: suggestion.expiryDate,
          fileName: moved.name,
          oneDriveUrl: moved.webUrl,
          aiConfidence: suggestion.confidence,
        },
        { read: { text: extracted.text, method: extracted.method, confidence: extracted.ocrConfidence }, verifiedBy: null, source: "onedrive_inbox" },
      );
      const who = isClient ? client!.code : `${staff!.firstName} ${staff!.lastName}`;
      const link = isClient ? `/clients/${client!.id}` : `/staff/${staff!.id}`;
      await ensureTask({
        sourceKey: `doccheck:${document.id}`,
        title: result.status === "passed" ? `Confirm ${who}'s ${type.name.toLowerCase()} (all checks passed)` : `Check ${who}'s ${type.name.toLowerCase()}: ${result.failed + result.warnings} thing${result.failed + result.warnings === 1 ? "" : "s"} to look at`,
        description: result.checks.filter((c) => c.status !== "ok").map((c) => `${c.label}: ${c.detail}`).join("\n") || "Added from the OneDrive inbox. Open it and mark it as checked.",
        tag: isClient ? "Clients" : "Staff",
        priority: result.status === "passed" ? "NORMAL" : "HIGH",
        link,
      });
      if (result.status !== "passed") {
        await notifyRoles(ESCALATION_ROLES, `A new ${type.name.toLowerCase()} for ${who} needs a look`, "Added from the OneDrive inbox.", link);
      }
      added++;
    } catch (e) {
      console.error("Inbox document failed", item.name, (e as Error).message);
    }
  }
  return { found: items.length, added, needsLook };
}
