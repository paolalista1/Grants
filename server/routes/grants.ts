import type { Express } from "express";
import { storage } from "../storage";
import { insertGrantSchema } from "@shared/schema";

export function registerGrantRoutes(app: Express) {
  app.get("/api/grants", async (_req, res) => {
    try {
      const grants = await storage.getGrants();
      res.json(grants);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/grants/:id", async (req, res) => {
    try {
      const grant = await storage.getGrant(parseInt(req.params.id));
      if (!grant) return res.status(404).json({ message: "Grant not found" });
      res.json(grant);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/grants", async (req, res) => {
    try {
      const parsed = insertGrantSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Invalid data", errors: parsed.error.flatten() });
      }
      const grant = await storage.createGrant(parsed.data);
      res.status(201).json(grant);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.patch("/api/grants/:id", async (req, res) => {
    try {
      const parsed = insertGrantSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Invalid data", errors: parsed.error.flatten() });
      }
      const grant = await storage.updateGrant(parseInt(req.params.id), parsed.data);
      res.json(grant);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.delete("/api/grants/:id", async (req, res) => {
    try {
      await storage.deleteGrant(parseInt(req.params.id));
      res.status(204).send();
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });
}
