import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { env, isProd } from "./env.js";
import { errorHandler, HttpError } from "./lib/http.js";
import { loadUser, requireAuth } from "./auth/session.js";
import { auth } from "./routes/auth.js";
import { users } from "./routes/users.js";
import { people } from "./routes/people.js";
import { documents } from "./routes/documents.js";
import { work } from "./routes/work.js";
import { homes } from "./routes/homes.js";
import { office, inbound } from "./routes/office.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          imgSrc: ["'self'", "data:"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          fontSrc: ["'self'", "https://fonts.gstatic.com"],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      hsts: isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
    }),
  );
  app.use(express.json({ limit: "2mb" }));
  app.use(cookieParser());
  // No caching of anything that may hold client information.
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  app.get("/api/health", (_req, res) => res.json({ ok: true }));

  // Inbound email webhook authenticates with its own shared secret, not a session.
  app.use("/api", inbound);

  app.use("/api", loadUser);
  app.use("/api/auth", auth);
  app.use("/api", requireAuth);
  app.use("/api/users", users);
  app.use("/api", people);
  app.use("/api", documents);
  app.use("/api", work);
  app.use("/api", homes);
  app.use("/api", office);
  app.use("/api", (_req, _res, next) => next(new HttpError(404, "Not found")));

  if (env.SERVE_WEB) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const web = path.resolve(here, "../../web/dist");
    if (existsSync(web)) {
      app.use(
        express.static(web, {
          index: false,
          maxAge: "1h",
          setHeaders: (res, file) => {
            // The service worker and app manifest must always be fresh so updates reach every device.
            if (file.endsWith("sw.js") || file.endsWith(".webmanifest")) res.setHeader("Cache-Control", "no-cache");
          },
        }),
      );
      app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(web, "index.html")));
    }
  }

  app.use(errorHandler);
  return app;
}
