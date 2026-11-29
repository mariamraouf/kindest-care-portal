# Going live

The portal is built to hold protected health information (PHI). The code does its part: roles, two-step login, audit log, encryption in transit, no caching, least-necessary data for staff. HIPAA also depends on where it runs and who it talks to. **No real client or staff information goes in until every item in step 1 is done.**

## 1. Agreements (BAAs) first

Every service that stores or touches client information needs a signed Business Associate Agreement with Kindest Care.

| Service | Used for | Notes |
| --- | --- | --- |
| Hosting (app + database) | Runs the portal and stores the data | See step 2. The BAA must cover both the app service and the database. |
| Microsoft 365 | OneDrive files, email | Microsoft's BAA covers business plans. Check the agency is on a business plan, not a personal OneDrive. |
| AI provider | Reading documents, drafting forms | Only needed when `AI_PROVIDER=http`. With the built-in rules, nothing leaves the server. |
| Email sending | Reminders, payee emails | Use Microsoft 365 SMTP (already covered) rather than a separate email service. |
| Backups | Database backups | Covered if they're inside the same hosting account. |

## 2. Hosting

Pick a host that signs a BAA for both a container or app service and a managed PostgreSQL database:

- **Azure** (App Service + Azure Database for PostgreSQL). The agency already uses Microsoft 365, and Microsoft's BAA covers in-scope Azure services. Confirm both services are listed as in scope.
- **Aptible**. A platform built for HIPAA apps. The simplest to run, and it signs a BAA on its HIPAA plans.
- **AWS** (App Runner or ECS + RDS PostgreSQL) under the AWS BAA, using HIPAA-eligible services only.

Whatever you choose:

- **Database:** encryption at rest on, TLS required (`DATABASE_SSL=true`), automatic daily backups kept at least 30 days, point-in-time restore on.
- **App:** HTTPS only, with a custom domain such as `portal.kindestcare.com`.
- **Deploy:** the `Dockerfile` builds one container. It applies migrations on start, then serves the API, the web app and the scheduled jobs.
- **Instances:** run **one** instance. The scheduler runs inside the app, so two instances would send reminders twice.

## 3. Settings

Copy `server/.env.example` and fill it in on the host. You need at least:

- `NODE_ENV=production`
- `DATABASE_URL` and `DATABASE_SSL=true`
- `JWT_SECRET`: generate it with `openssl rand -base64 48`, and never reuse it
- `REQUIRE_MFA=true`: everyone has to set up two-step login before they can use the portal
- `SERVE_WEB=true` and `RUN_JOBS=true`
- The SMTP settings for a Microsoft 365 mailbox, e.g. `portal@kindestcare.com`

## 4. First sign-in

1. Run the migrations. The container does this on start.
2. Don't run the seed in production. Create the first administrator from a one-off shell on the host:

   ```bash
   node -e "
   import('./server/dist/db/index.js').then(async ({db, schema, pool}) => {
     const { hashPassword } = await import('./server/dist/auth/session.js');
     await db.insert(schema.users).values({ email: 'OWNER@kindestcare.com', name: 'OWNER NAME', role: 'ADMIN', passwordHash: await hashPassword('A-LONG-TEMPORARY-PASSWORD-1') });
     await pool.end();
   })"
   ```

3. Sign in, set up two-step login, and change the password.
4. In **Settings, Document types**, check the list and the reminder days. The defaults come from the SOP manual.
5. Add homes, then clients, then staff. Create users for staff and link each one to their staff record.

## 5. Optional connections

**OneDrive.** Uploaded documents are saved and renamed in OneDrive automatically.
- Register an app in Microsoft Entra ID with the **application** permission `Files.ReadWrite.All`, and grant admin consent.
- Set `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET` and `MS_DRIVE_USER` (the OneDrive owner).
- Files go to `Kindest Care/Clients/<code>/` and `Kindest Care/Staff/<Last, First>/`.

**Incidents and bills inboxes.**
- Create two shared mailboxes in Microsoft 365, e.g. `incidents@` and `bills@`.
- For each one, a Power Automate flow: *When a new email arrives (V2)*, then *HTTP POST* to `https://portal.kindestcare.com/api/inbound/incidents` (or `/bills`).
  - Send the header `X-Inbound-Secret: <INBOUND_EMAIL_SECRET>`.
  - Send a JSON body: `{ "from": <From>, "subject": <Subject>, "text": <Body preview or plain body> }`.
- Bills are matched to a home by the account number on the home's utility accounts.

**AI provider.**
- Set `AI_PROVIDER=http`, plus `AI_BASE_URL`, `AI_API_KEY` and `AI_MODEL` for a chat-completions style endpoint.
- Only use a provider covered by a signed BAA.

## 6. Policies to put in place alongside the portal

- Who gets which role, and removing access the same day someone leaves. Switch the user off in **Settings, Users**.
- Reviewing the audit log at least monthly (**Settings, Audit log**). This is part of the monthly QA sample.
- Staff use client codes, not full names, in chat.
- A breach response plan. The SOP manual's timelines apply (60 days to notify affected people).

## What's still manual by design

- **iConnect.** It's the state's system, and nothing can log into it automatically.
- **Signatures.** The portal prepares the form, people sign it.
- **Submitting the APD incident report, and calling the Abuse Hotline.**
- **Paying rent on the landlord's portal.**
- **Medicaid claims in FLMMIS.**
