// The portal's AI layer. Every AI feature goes through these five functions.
//
// Two providers:
//  - "mock": rule-based, runs offline, no data leaves the server. Used in development and as a safe fallback.
//  - "http": any chat-completions style endpoint (set AI_BASE_URL, AI_API_KEY, AI_MODEL).
//    Only point this at a provider that has signed a BAA with the agency. Client data is sent to it.
//
// Every AI output is a draft or a suggestion. People approve anything that is signed, sent or paid.

import { env } from "../env.js";
import dayjs from "dayjs";
import customParse from "dayjs/plugin/customParseFormat.js";
dayjs.extend(customParse);

// ---------- Types ----------

export type Candidates = {
  clients: { id: string; code: string; name: string }[];
  staff: { id: string; name: string; email?: string | null }[];
  types: { code: string; name: string; appliesTo: "CLIENT" | "STAFF" }[];
};

export type DocExtraction = {
  typeCode: string | null;
  personKind: "CLIENT" | "STAFF" | null;
  personId: string | null;
  issueDate: string | null;
  expiryDate: string | null;
  title: string;
  confidence: number; // 0..1
  reasons: string[];
};

export type LogForReview = {
  id: string;
  date: string;
  service: string;
  timeIn: string;
  timeOut: string;
  notes: string;
  clientCode: string;
  clientGoals: string | null;
  authorized: { service: string; startDate: string; endDate: string }[];
};
export type LogReviewResult = { summary: string; issues: { logId: string | null; issue: string }[] };

export type FormInput = {
  kind: string;
  title: string;
  agency: string;
  client: { code: string; name: string; dateOfBirth: string | null; medicaidId: string | null; services: string[]; goals: string | null; home: string | null; supportCoordinator: string | null };
  ownerUpdate: string;
  recentLogs: { date: string; service: string; notes: string }[];
  periodLabel: string;
};

export type IncidentInput = {
  agency: string;
  severity: string;
  category: string;
  occurredAt: string;
  location: string | null;
  description: string;
  actionsTaken: string | null;
  reportedBy: string;
  client: { code: string; name: string; dateOfBirth: string | null; medicaidId: string | null; home: string | null } | null;
  staff: { name: string; title: string } | null;
  hotlineCalled: boolean;
};

export type ParsedIncident = {
  clientId: string | null;
  staffId: string | null;
  occurredAt: string | null; // ISO
  severity: "CRITICAL" | "REPORTABLE";
  category: string;
  location: string | null;
  description: string;
  actionsTaken: string | null;
};

export interface AIProvider {
  name: string;
  extractDocument(input: { fileName: string; text: string; candidates: Candidates }): Promise<DocExtraction>;
  reviewWeek(input: { staffName: string; logs: LogForReview[] }): Promise<LogReviewResult>;
  draftForm(input: FormInput): Promise<string>;
  draftIncident(input: IncidentInput): Promise<string>;
  parseIncidentEmail(input: { from: string; subject: string; body: string; receivedAt: string; candidates: Candidates }): Promise<ParsedIncident>;
}

// ---------- Shared rules ----------

/** Incident categories that APD treats as critical (oral report within 1 hour). */
export const CRITICAL_CATEGORIES = [
  "Abuse, neglect or exploitation",
  "Death",
  "Missing person",
  "Arrest or law enforcement involvement",
  "Serious injury",
  "Sexual misconduct",
  "Media involvement",
];
export const REPORTABLE_CATEGORIES = [
  "Fall without serious injury",
  "Unplanned hospitalization or ER visit",
  "Medication error",
  "Property damage",
  "Behavioral incident",
  "Use of restraint",
  "Other",
];

const CRITICAL_WORDS: [RegExp, string][] = [
  [/\b(abuse|abused|neglect|exploit\w*|hit him|hit her|slapped)\b/i, "Abuse, neglect or exploitation"],
  [/\b(died|death|deceased|passed away)\b/i, "Death"],
  [/\b(missing|eloped|wandered off|can'?t find)\b/i, "Missing person"],
  [/\b(arrest\w*|police|baker act\w*|law enforcement)\b/i, "Arrest or law enforcement involvement"],
  [/\b(sexual|inappropriate touch\w*)\b/i, "Sexual misconduct"],
  [/\b(broken|fracture\w*|unconscious|seizure|bleeding heavily|stitches|admitted)\b/i, "Serious injury"],
  [/\b(news|reporter|media)\b/i, "Media involvement"],
];
const REPORTABLE_WORDS: [RegExp, string][] = [
  [/\b(fell|fall|slipped|tripped)\b/i, "Fall without serious injury"],
  [/\b(hospital|emergency room|\ber\b|urgent care|ambulance)\b/i, "Unplanned hospitalization or ER visit"],
  [/\b(medication|meds|dose|pill)\b/i, "Medication error"],
  [/\b(damage\w*|broke the|smashed)\b/i, "Property damage"],
  [/\b(aggress\w*|outburst|behavio\w*|tantrum|self-injur\w*)\b/i, "Behavioral incident"],
  [/\b(restrain\w*)\b/i, "Use of restraint"],
];

export function classifyIncident(text: string): { severity: "CRITICAL" | "REPORTABLE"; category: string } {
  for (const [re, cat] of CRITICAL_WORDS) if (re.test(text)) return { severity: "CRITICAL", category: cat };
  for (const [re, cat] of REPORTABLE_WORDS) if (re.test(text)) return { severity: "REPORTABLE", category: cat };
  return { severity: "REPORTABLE", category: "Other" };
}

const DATE_RE = /\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/g;
function normDate(m: string, d: string, y: string): string | null {
  const yy = y.length === 2 ? `20${y}` : y;
  const p = dayjs(`${yy}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`, "YYYY-MM-DD", true);
  return p.isValid() ? p.format("YYYY-MM-DD") : null;
}

/** Finds a date that follows one of the given words, e.g. "Expires: 11/13/2026". */
function dateAfter(text: string, words: RegExp): string | null {
  const re = new RegExp(words.source + String.raw`[^0-9]{0,25}(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})`, "i");
  const m = text.match(re);
  if (!m) return null;
  // The keyword pattern has its own groups, so the date parts are always the last three.
  const [mm, dd, yy] = m.slice(-3);
  return normDate(mm, dd, yy);
}

const TYPE_HINTS: [RegExp, string][] = [
  [/driver'?s? licen[cs]e|\bDL\b/i, "DL"],
  [/auto(mobile)? insurance|car insurance|insurance card|policy number/i, "AUTO"],
  [/medication (administration )?validation|\bMAV\b|\bMVC\b/i, "MAV"],
  [/\bCPR\b|first aid/i, "CPR"],
  [/\bHIPAA\b/i, "HIPAA"],
  [/zero tolerance/i, "ZT"],
  [/level 2|background screening|clearinghouse/i, "L2"],
  [/direct care core competenc/i, "DCCC"],
  [/quarterly summary/i, "QS"],
  [/implementation plan/i, "IP"],
  [/informed consent/i, "CONSENT"],
  [/annual medical|physical exam|medical (evaluation|form)/i, "MED"],
  [/housing survey|home safety/i, "HOUSING"],
  [/support plan/i, "SP"],
  [/medicaid card/i, "MCARD"],
];

// ---------- Mock provider (rule-based, offline) ----------

export const mockProvider: AIProvider = {
  name: "built-in rules",

  async extractDocument({ fileName, text, candidates }) {
    const reasons: string[] = [];
    const base = fileName.replace(/\.[a-z0-9]+$/i, "");
    let typeCode: string | null = null;
    let personKind: "CLIENT" | "STAFF" | null = null;
    let personId: string | null = null;
    let issueDate: string | null = null;
    let expiryDate: string | null = null;
    let score = 0;

    // 1) The agency's own naming pattern: CODE_TYPE_MM-DD-YYYY[_IC], e.g. JD01_QS_03-01-2026_IC
    const parts = base.split(/[_\s]+/);
    const typeCodes = new Set(candidates.types.map((t) => t.code.toUpperCase()));
    const client = candidates.clients.find((c) => parts.some((p) => p.toUpperCase() === c.code.toUpperCase()));
    if (client) {
      personKind = "CLIENT";
      personId = client.id;
      score += 0.35;
      reasons.push(`File name matches client ${client.code}`);
    }
    const tPart = parts.find((p) => typeCodes.has(p.toUpperCase()));
    if (tPart) {
      typeCode = tPart.toUpperCase();
      score += 0.3;
      reasons.push(`File name has document type ${typeCode}`);
    }
    const fnDate = base.match(/(\d{1,2})[-.](\d{1,2})[-.](\d{4})/);
    if (fnDate) {
      issueDate = normDate(fnDate[1], fnDate[2], fnDate[3]);
      if (issueDate) {
        score += 0.15;
        reasons.push(`Date ${issueDate} taken from the file name`);
      }
    }

    // 2) Staff name in file name or text
    if (!personId) {
      const hay = `${base.replace(/[_-]+/g, " ")} ${text}`.toLowerCase();
      const s = candidates.staff.find((st) => {
        const [first, ...rest] = st.name.toLowerCase().split(" ");
        const last = rest.join(" ");
        return hay.includes(`${first} ${last}`) || hay.includes(`${last} ${first}`) || hay.includes(`${last}, ${first}`);
      });
      if (s) {
        personKind = "STAFF";
        personId = s.id;
        score += 0.35;
        reasons.push(`Found staff name ${s.name}`);
      }
    }

    // 3) Document type from words in the text
    if (!typeCode) {
      const hay = `${base} ${text}`;
      const hit = TYPE_HINTS.find(([re, code]) => re.test(hay) && typeCodes.has(code));
      if (hit) {
        typeCode = hit[1];
        score += 0.25;
        reasons.push(`Text looks like a ${candidates.types.find((t) => t.code === typeCode)?.name}`);
      }
    }

    // 4) Dates from the text
    const exp = dateAfter(text, /(expir\w*|exp\.?|valid (until|through|thru)|renewal date|due)/);
    if (exp) {
      expiryDate = exp;
      score += 0.2;
      reasons.push(`Expiry date ${exp} found in the document`);
    }
    const iss = dateAfter(text, /(issued?|\biss\b\.?|effective|date of (exam|service)|completed|signed)/);
    if (iss && !issueDate) {
      issueDate = iss;
      reasons.push(`Issue date ${iss} found in the document`);
    }
    if (!expiryDate && !issueDate) {
      const all = [...text.matchAll(DATE_RE)].map((m) => normDate(m[1], m[2], m[3])).filter(Boolean) as string[];
      if (all.length) {
        all.sort();
        expiryDate = all.at(-1)!;
        reasons.push(`Latest date in the document (${expiryDate}) used as the expiry date. Please check.`);
      }
    }

    if (typeCode && !personKind) {
      personKind = candidates.types.find((t) => t.code === typeCode)?.appliesTo ?? null;
    }
    const tname = candidates.types.find((t) => t.code === typeCode)?.name ?? "Document";
    return {
      typeCode,
      personKind,
      personId,
      issueDate,
      expiryDate,
      title: tname,
      confidence: Math.min(1, Number(score.toFixed(2))),
      reasons,
    };
  },

  async reviewWeek({ staffName, logs }) {
    const D = (d: string) => dayjs(d).format("ddd MMM D");
    const issues: { logId: string | null; issue: string }[] = [];
    const byDay = new Map<string, LogForReview[]>();
    for (const l of logs) {
      const auth = l.authorized.find(
        (a) => a.service.toLowerCase() === l.service.toLowerCase() && a.startDate <= l.date && a.endDate >= l.date,
      );
      if (!auth) {
        const anyService = l.authorized.find((a) => a.service.toLowerCase() === l.service.toLowerCase());
        issues.push({
          logId: l.id,
          issue: anyService
            ? `${D(l.date)}, ${l.clientCode}: ${l.service} is outside the authorization dates (${D(anyService.startDate)} to ${D(anyService.endDate)}). This can't be billed.`
            : `${D(l.date)}, ${l.clientCode}: there's no approved Service Authorization for ${l.service}. This can't be billed.`,
        });
      }
      if (l.timeOut <= l.timeIn) issues.push({ logId: l.id, issue: `${D(l.date)}, ${l.clientCode}: time out (${l.timeOut}) is not after time in (${l.timeIn}).` });
      const words = l.notes.trim().split(/\s+/).filter(Boolean).length;
      if (words < 12) {
        issues.push({ logId: l.id, issue: `${D(l.date)}, ${l.clientCode}: the note is too short (${words} words). Describe what you did and how it worked toward the client's goals.` });
      } else if (l.clientGoals) {
        const goalWords = l.clientGoals
          .toLowerCase()
          .split(/[^a-z]+/)
          .filter((w) => w.length > 4);
        const notes = l.notes.toLowerCase();
        if (goalWords.length && !goalWords.some((w) => notes.includes(w)) && !/goal/i.test(l.notes)) {
          issues.push({ logId: l.id, issue: `${D(l.date)}, ${l.clientCode}: the note doesn't connect to any of the client's goals. Add which goal you worked on and how.` });
        }
      }
      if (/\b(copy|same as (yesterday|above|before))\b/i.test(l.notes)) {
        issues.push({ logId: l.id, issue: `${D(l.date)}, ${l.clientCode}: the note looks copied from another day. Each note needs to describe that day's service.` });
      }
      const k = l.date;
      byDay.set(k, [...(byDay.get(k) ?? []), l]);
    }
    for (const [d, list] of byDay) {
      const sorted = [...list].sort((a, b) => a.timeIn.localeCompare(b.timeIn));
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].timeIn < sorted[i - 1].timeOut) {
          issues.push({ logId: sorted[i].id, issue: `${D(d)}: ${sorted[i - 1].clientCode} ${sorted[i - 1].timeIn} to ${sorted[i - 1].timeOut} overlaps with ${sorted[i].clientCode} ${sorted[i].timeIn} to ${sorted[i].timeOut}.` });
        }
      }
    }
    const summary = !logs.length
      ? `${staffName} has no service logs this week.`
      : issues.length
        ? `${staffName}: ${logs.length} log${logs.length === 1 ? "" : "s"}, ${issues.length} ${issues.length === 1 ? "needs" : "need"} fixing before billing.`
        : `${staffName}: ${logs.length} log${logs.length === 1 ? "" : "s"}, all look good.`;
    return { summary, issues };
  },

  async draftForm(f) {
    const goals = f.client.goals ? f.client.goals.split(/\n|;/).map((g) => g.trim()).filter(Boolean) : [];
    const logLines = f.recentLogs.slice(0, 8).map((l) => `- ${l.date} (${l.service}): ${l.notes}`);
    const head = [
      f.title.toUpperCase(),
      `Agency: ${f.agency}`,
      `Client: ${f.client.name} (${f.client.code})`,
      f.client.dateOfBirth ? `Date of birth: ${f.client.dateOfBirth}` : null,
      f.client.medicaidId ? `Medicaid ID: ${f.client.medicaidId}` : null,
      `Services: ${f.client.services.join(", ") || "Not recorded"}`,
      f.client.home ? `Residence: ${f.client.home}` : null,
      f.client.supportCoordinator ? `Waiver Support Coordinator: ${f.client.supportCoordinator}` : null,
      `Period: ${f.periodLabel}`,
    ].filter(Boolean);
    const sections = [
      "",
      "SUMMARY OF THE PERIOD",
      f.ownerUpdate.trim() || "[Add the update for this period]",
      "",
      "PROGRESS ON GOALS",
      ...(goals.length ? goals.map((g, i) => `${i + 1}. ${g}\n   Progress: [Describe progress, using the service notes below]`) : ["[No goals recorded on the client profile]"]),
      "",
      "HEALTH AND SAFETY",
      "Health and safety have been maintained. [Note any changes in physical or mental health, appointments, or medication changes.]",
      "",
      "RIGHTS AND CHOICES",
      `${f.client.name} was informed of their rights and choices.`,
      "",
      "SUPPORTING SERVICE NOTES",
      ...(logLines.length ? logLines : ["[No service notes found for this period]"]),
      "",
      "SIGNATURES",
      "Client / legal representative: ______________________  Date: __________",
      "Provider: ______________________  Date: __________",
      "Case manager / WSC: ______________________  Date: __________",
    ];
    return [...head, ...sections].join("\n");
  },

  async draftIncident(i) {
    return [
      "APD INCIDENT REPORT (DRAFT FOR REVIEW)",
      `Provider: ${i.agency}`,
      `Incident type: ${i.severity === "CRITICAL" ? "Critical" : "Reportable"}. Category: ${i.category}`,
      `Date and time of incident: ${dayjs(i.occurredAt).format("MM/DD/YYYY h:mm A")}`,
      `Location: ${i.location ?? "[Add location]"}`,
      "",
      "INDIVIDUAL",
      i.client
        ? `Name: ${i.client.name} (${i.client.code})\nDate of birth: ${i.client.dateOfBirth ?? "[Add]"}\nMedicaid ID: ${i.client.medicaidId ?? "[Add]"}\nResidence: ${i.client.home ?? "[Add]"}`
        : "[Select the client this incident involves]",
      "",
      "STAFF INVOLVED",
      i.staff ? `${i.staff.name}, ${i.staff.title}` : "[Add staff involved]",
      "",
      "DESCRIPTION OF INCIDENT",
      i.description,
      "",
      "IMMEDIATE ACTIONS TAKEN",
      i.actionsTaken ?? "[Describe what was done to keep the person safe, and who was notified]",
      "",
      "NOTIFICATIONS",
      `Florida Abuse Hotline called: ${i.hotlineCalled ? "Yes" : i.severity === "CRITICAL" && /abuse|neglect|exploit/i.test(i.category) ? "REQUIRED. Call 1-800-962-2873 now if not done" : "No / not required"}`,
      "Guardian / representative notified: [Yes / No, date and time]",
      "Waiver Support Coordinator notified: [Yes / No, date and time]",
      "",
      `Reported by: ${i.reportedBy}`,
      "Completed by: ______________________  Date: __________",
    ].join("\n");
  },

  async parseIncidentEmail({ from, subject, body, receivedAt, candidates }) {
    const text = `${subject}\n${body}`;
    const { severity, category } = classifyIncident(text);
    const client = candidates.clients.find(
      (c) => new RegExp(`\\b${c.code}\\b`, "i").test(text) || text.toLowerCase().includes(c.name.toLowerCase()),
    );
    const staff = candidates.staff.find((s) => s.email && s.email.toLowerCase() === from.toLowerCase());
    let occurredAt: string | null = null;
    const dm = text.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:\s+(?:at\s+)?(\d{1,2}):(\d{2})\s*(am|pm)?)?/i);
    if (dm) {
      const day = normDate(dm[1], dm[2], dm[3]);
      if (day) {
        let hh = dm[4] ? Number(dm[4]) : 12;
        if (dm[6]?.toLowerCase() === "pm" && hh < 12) hh += 12;
        if (dm[6]?.toLowerCase() === "am" && hh === 12) hh = 0;
        occurredAt = dayjs(`${day} ${String(hh).padStart(2, "0")}:${dm[5] ?? "00"}`).toISOString();
      }
    }
    const loc = text.match(/\b(?:at|in) (the )?(home|house|kitchen|bathroom|bedroom|community|day program|store|park|car|van)\b/i);
    return {
      clientId: client?.id ?? null,
      staffId: staff?.id ?? null,
      occurredAt: occurredAt ?? receivedAt,
      severity,
      category,
      location: loc ? loc[0].replace(/^(at|in) /i, "") : null,
      description: body.trim(),
      actionsTaken: null,
    };
  },
};

// ---------- HTTP provider (chat-completions compatible) ----------

async function chat(system: string, user: string, json: boolean): Promise<string> {
  if (!env.AI_BASE_URL || !env.AI_API_KEY || !env.AI_MODEL) throw new Error("AI is not configured");
  const res = await fetch(`${env.AI_BASE_URL.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.AI_API_KEY}` },
    body: JSON.stringify({
      model: env.AI_MODEL,
      temperature: 0.2,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      ...(json ? { response_format: { type: "json_object" } } : {}),
    }),
  });
  if (!res.ok) throw new Error(`AI request failed (${res.status})`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const out = data.choices?.[0]?.message?.content;
  if (!out) throw new Error("AI returned an empty answer");
  return out;
}

const parseJson = <T>(s: string): T => JSON.parse(s.replace(/^```(json)?|```$/g, "").trim()) as T;

const RULES =
  "You work for a Florida APD iBudget Waiver provider. Be accurate and conservative. Never invent facts, names, dates or numbers that are not in the input. When something is missing, leave a [bracketed placeholder].";

export const httpProvider: AIProvider = {
  name: "AI",
  async extractDocument({ fileName, text, candidates }) {
    const out = await chat(
      `${RULES} You read compliance documents and return JSON only: {"typeCode": string|null, "personKind": "CLIENT"|"STAFF"|null, "personId": string|null, "issueDate": "YYYY-MM-DD"|null, "expiryDate": "YYYY-MM-DD"|null, "title": string, "confidence": number 0-1, "reasons": string[]}. Pick typeCode and personId only from the candidate lists.`,
      JSON.stringify({ fileName, text: text.slice(0, 12000), candidates }),
      true,
    );
    return parseJson<DocExtraction>(out);
  },
  async reviewWeek({ staffName, logs }) {
    const out = await chat(
      `${RULES} You review a direct care worker's service logs for one week, the way a Medicaid auditor would. A log fails if: the service isn't covered by an approved authorization on that date; time out isn't after time in; times overlap; the note doesn't describe what was done and how it relates to the client's goals; the note looks copied. Return JSON only: {"summary": string, "issues": [{"logId": string|null, "issue": string}]}. Write each issue as a direct, specific instruction to the staff member.`,
      JSON.stringify({ staffName, logs }),
      true,
    );
    return parseJson<LogReviewResult>(out);
  },
  async draftForm(input) {
    return chat(
      `${RULES} Draft the requested form in plain text, ready for review and signature. Use the owner's update and the service notes as the only sources. Keep the agency's usual sections: summary, progress on each goal, health and safety, rights and choices, signatures.`,
      JSON.stringify(input),
      false,
    );
  },
  async draftIncident(input) {
    return chat(
      `${RULES} Complete an APD incident report in plain text from the details given, for the owner to review before sending to the APD regional office. Use clear headed sections: provider, incident type and category, date/time, location, individual, staff involved, description, immediate actions, notifications, reported by.`,
      JSON.stringify(input),
      false,
    );
  },
  async parseIncidentEmail({ from, subject, body, receivedAt, candidates }) {
    const out = await chat(
      `${RULES} A staff member emailed an incident. Extract JSON only: {"clientId": string|null, "staffId": string|null, "occurredAt": ISO string|null, "severity": "CRITICAL"|"REPORTABLE", "category": string, "location": string|null, "description": string, "actionsTaken": string|null}. Critical categories: ${CRITICAL_CATEGORIES.join("; ")}. Reportable: ${REPORTABLE_CATEGORIES.join("; ")}. When unsure between critical and reportable, choose CRITICAL. Pick ids only from the candidates.`,
      JSON.stringify({ from, subject, body, receivedAt, candidates }),
      true,
    );
    const parsed = parseJson<ParsedIncident>(out);
    // Safety net: if the rules see a critical keyword, never let it be downgraded.
    const rule = classifyIncident(`${subject}\n${body}`);
    if (rule.severity === "CRITICAL") parsed.severity = "CRITICAL";
    return parsed;
  },
};

// ---------- Selection with a safe fallback ----------

function withFallback(primary: AIProvider): AIProvider {
  const wrap =
    <K extends keyof Omit<AIProvider, "name">>(k: K) =>
    async (input: Parameters<AIProvider[K]>[0]) => {
      try {
        // @ts-expect-error same signature
        return await primary[k](input);
      } catch (e) {
        console.error(`AI ${k} failed, using built-in rules instead:`, (e as Error).message);
        // @ts-expect-error same signature
        return mockProvider[k](input);
      }
    };
  return {
    name: primary.name,
    extractDocument: wrap("extractDocument") as AIProvider["extractDocument"],
    reviewWeek: wrap("reviewWeek") as AIProvider["reviewWeek"],
    draftForm: wrap("draftForm") as AIProvider["draftForm"],
    draftIncident: wrap("draftIncident") as AIProvider["draftIncident"],
    parseIncidentEmail: wrap("parseIncidentEmail") as AIProvider["parseIncidentEmail"],
  };
}

export const ai: AIProvider = env.AI_PROVIDER === "http" ? withFallback(httpProvider) : mockProvider;
