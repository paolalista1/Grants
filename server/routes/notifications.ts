import type { Express } from "express";
import { storage } from "../storage";

export function registerNotificationRoutes(app: Express) {
  app.get("/api/notifications", async (_req, res) => {
    try {
      const notifs = await storage.getNotifications();
      const unreadCount = await storage.getUnreadNotificationCount();
      res.json({ notifications: notifs, unreadCount });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/notifications/mark-read/:id", async (req, res) => {
    try {
      await storage.markNotificationRead(parseInt(req.params.id));
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/notifications/mark-all-read", async (_req, res) => {
    try {
      await storage.markAllNotificationsRead();
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });
}
