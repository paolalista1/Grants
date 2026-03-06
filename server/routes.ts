import type { Express } from "express";
import type { Server } from "http";
import { registerNonprofitRoutes } from "./routes/nonprofit";
import { registerGrantRoutes } from "./routes/grants";
import { registerDiscoveryRoutes } from "./routes/discovery";
import { registerDocumentRoutes } from "./routes/documents";
import { registerApplicationRoutes } from "./routes/applications";
import { registerAnswerLibraryRoutes } from "./routes/answer-library";
import { registerGrantSourceRoutes } from "./routes/grant-sources";
import { registerNotificationRoutes } from "./routes/notifications";
import { registerDashboardRoutes } from "./routes/dashboard";
import { registerWritingRoutes } from "./routes/writing";

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  registerNonprofitRoutes(app);
  registerGrantRoutes(app);
  registerDiscoveryRoutes(app);
  registerDocumentRoutes(app);
  registerApplicationRoutes(app);
  registerAnswerLibraryRoutes(app);
  registerGrantSourceRoutes(app);
  registerNotificationRoutes(app);
  registerDashboardRoutes(app);
  registerWritingRoutes(app);

  return httpServer;
}
