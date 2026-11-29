# Kindest Care Portal

The operations portal for Kindest Care Services, a Florida APD iBudget Waiver provider. It keeps every client, staff member, home, document and deadline in one place. It reminds staff on its own, and AI reads documents, checks service logs and drafts forms. Anything that gets signed, sent to the state or pays money waits for the owner.

iConnect stays the system of record for billing. OneDrive stays where files live. This portal is everything around them.

## What it does

| Area | What happens |
| --- | --- |
| **Documents and expiry** | Every licence, insurance card, certificate, consent, plan and medical form, with its expiry date. Upload a file and the AI reads the type, the person and the dates. Staff are reminded at 40 days and then weekly. The owner is told at 14 days. When a required document expires, the staff member is marked **not cleared to work**. |
| **Weekly log review** | Every Monday at 6:00, last week's service logs are checked against each client's goals and Service Authorizations: no SA, dates outside the SA, time out before time in, overlapping shifts, short or copied notes. Staff get exact corrections. The owner gets a summary. |
| **Incidents** | Staff use the form or email the incidents inbox. The deadline is set straight away: 1 hour for critical incidents (8 to 9 a.m. next morning overnight), end of the next business day for the written form, skipping weekends and federal holidays. The AI drafts the APD form. The owner reviews and sends it. Warnings fire before a deadline is missed. Abuse cases show the hotline number. |
| **Plans and forms** | Quarterly summaries (Q3 doubles as the annual report) and implementation plans appear 30 days before they're due. The owner types a quick update, the AI drafts the form from it and the service notes, and the owner reviews and signs. |
| **Homes and rent** | One page per home per month. Bills are added by hand or arrive by email, matched by account number. Each client's share comes from their percentage, to the cent. Payee emails with the bills attached wait for approval. Rent is prepared and the owner clicks pay. Reimbursements are tracked, with a follow-up after 14 days. |
| **Service Authorizations** | Reminders 30 days before an SA ends, so the coordinator can be contacted in time. |
| **Tasks** | A board (to do, in progress, done). Reminders and follow-ups land here on their own, never twice. |
| **Chat** | Channels for the team, with private channels for the office. |
| **Email approvals** | Anything going outside the agency with amounts or client details waits here. Staff reminders go out on their own. |
| **iConnect entry queue** | What the outsourced data entry person needs to enter in iConnect. The office verifies it after. |
| **QA reviews** | A monthly random sample, a quarterly file review and an annual SOP review, created on the 1st. |
| **Staff portal** | Staff see only their own documents, corrections and tasks, upload renewals, submit logs and report incidents. |
| **Security** | Roles, two-step login, account lockout, 10-hour sessions, every view and change of client or staff information in the audit log, no caching, strict security headers. |

## Run it on your computer

You need Node 22 and PostgreSQL 16.

```bash
npm install
cp server/.env.example server/.env    # then set DATABASE_URL and JWT_SECRET, and NODE_ENV=development
npm run db:migrate
npm run db:seed                       # example data, all made up
npm run dev                           # API on :4000, web app on :5173
```

Open http://localhost:5173. Every example account uses the password `KindestCare2026`:

| Role | Email |
| --- | --- |
| Administrator (owner) | owner@example.com |
| Administrator | mariam@example.com |
| Office Manager | office@example.com |
| Compliance / QA | qa@example.com |
| Billing | billing@example.com |
| Direct care staff | tanya.brooks@example.com, marcus.hill@example.com, denise.alvarez@example.com |
| iConnect data entry | entry@example.com |

The seed refuses to run when `NODE_ENV=production`.

## Tests

```bash
npm test
```

The tests use a separate database (`kcs_test`, or `TEST_DATABASE_URL`). They cover:

- the expiry ladder
- APD deadlines, including overnight, weekends and holidays
- the rent split
- plan due dates
- the AI rules
- a permissions check for every role against every main page
- the main workflows end to end

## How it's built

```
server/   Node + Express + TypeScript, Drizzle ORM on PostgreSQL
  src/db/schema.ts        the data model
  src/auth/permissions.ts who can do what (one place)
  src/services/           the work: documents, incidents, rent, log review, forms, email, AI, OneDrive
  src/jobs/scheduler.ts   when things run (agency time zone)
  src/routes/             the API
  drizzle/                database migrations
  test/                   tests
web/      React + Vite + TypeScript
  src/pages/              one file per area
```

**Automatic jobs** (America/New_York):

| When | Job |
| --- | --- |
| Every day, 7:00 | Document statuses and reminders, cleared-to-work, SA reminders, upcoming forms, reimbursement follow-ups |
| Monday, 6:00 | Weekly log review |
| 1st of the month, 6:15 | Rent periods for every home, bill request emails, monthly office tasks, QA reviews |
| Every 5 minutes | Incident inbox and deadline warnings |
| Every minute | Send approved emails |

You can also run any job by hand in **Settings, System**.

**The AI layer** (`server/src/services/ai.ts`) has two modes:
- **Built-in rules** (`AI_PROVIDER=mock`). Works offline, and nothing leaves the server. It reads the agency's file names (`JD01_QS_03-01-2026_IC.pdf`), finds dates and names in document text, classifies incidents, checks logs and fills form templates.
- **AI provider** (`AI_PROVIDER=http`). Any chat-completions style endpoint. Only use one that has signed a BAA with the agency. If a call fails, the portal falls back to the built-in rules. A critical incident can never be downgraded to reportable.

Every AI output is a draft or a suggestion that a person confirms.

## Going live

Read [docs/GO-LIVE.md](docs/GO-LIVE.md) before any real client information goes in.
