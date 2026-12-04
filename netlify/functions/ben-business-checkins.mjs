import { benOutreach } from "./market-directory.mjs";

export default async () => {
  const result = await benOutreach.tick();
  console.log("Ben business check-ins", { sent: result.sent, due: result.due_count, enabled: result.enabled });
};

// 17:00 UTC = 9 AM Pacific in winter, 10 AM in summer. Only weekday sends.
export const config = { schedule: "0 17 * * 1-5" };
