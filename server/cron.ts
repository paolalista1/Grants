import cron from "node-cron";
import { storage } from "./storage";

let discoveryRunning = false;

async function runBackgroundDiscovery() {
  if (discoveryRunning) {
    console.log("[CRON] Discovery already running, skipping...");
    return;
  }

  const nonprofit = await storage.getNonprofit();
  if (!nonprofit || !nonprofit.profileComplete) {
    console.log("[CRON] No active nonprofit profile, skipping discovery");
    return;
  }

  if (nonprofit.discoveryStatus === "running") {
    console.log("[CRON] Discovery already in progress (manual or previous cron), skipping");
    return;
  }

  const terms = nonprofit.grantMatchingTerms || [];
  const mission = nonprofit.mission || "";
  if (terms.length === 0 && !mission) {
    console.log("[CRON] Nonprofit has no matching terms or mission, skipping");
    return;
  }

  console.log(`[CRON] Starting automated grant discovery for: ${nonprofit.name}`);
  discoveryRunning = true;

  try {
    const baseUrl = `http://localhost:${process.env.PORT || 5000}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10 * 60 * 1000);

    const response = await fetch(`${baseUrl}/api/grants/discover-stream`, {
      signal: controller.signal,
      headers: { "Accept": "text/event-stream" },
    });

    clearTimeout(timeout);

    if (!response.ok) {
      throw new Error(`Discovery stream returned ${response.status}`);
    }

    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error("No response body reader available");
    }

    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (line.startsWith("data: ")) {
          try {
            const data = JSON.parse(line.slice(6));
            if (data.type === "complete") {
              console.log(`[CRON] Discovery complete: ${data.totalFound} grants found`);
            } else if (data.type === "error") {
              console.error(`[CRON] Discovery error: ${data.message}`);
            } else if (data.type === "grant_found") {
              console.log(`[CRON] Found grant #${data.count}: ${data.grant?.title}`);
            }
          } catch {
          }
        }
      }
    }

    console.log("[CRON] Automated discovery session ended");
  } catch (err: any) {
    console.error(`[CRON] Discovery failed: ${err.message}`);
    try {
      await storage.updateNonprofit(nonprofit.id, {
        discoveryStatus: "error",
        lastDiscoveryError: err.message,
        lastDiscoveryRun: new Date(),
      } as any);
    } catch {
    }
  } finally {
    discoveryRunning = false;
  }
}

export function startGrantDiscoveryCron() {
  cron.schedule("0 2,14 * * *", async () => {
    console.log("[CRON] Scheduled grant discovery starting...");
    await runBackgroundDiscovery();
  });

  console.log("[CRON] Grant discovery scheduled at 2 AM and 2 PM daily");
}

export { runBackgroundDiscovery };
