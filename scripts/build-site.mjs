import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(root, "dist");
const publicDirectories = new Set([
  "admin", "apps", "authority", "business-directory", "market-directory",
  "policies", "projects", "research", "services"
]);
const publicFile = /\.(html|css|js|png|jpe?g|webp|avif|gif|svg|ico|pdf|woff2?|ttf|mp4|webm|xml)$/i;

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const entry of await readdir(root, { withFileTypes: true })) {
  if ((entry.isDirectory() && publicDirectories.has(entry.name)) ||
      (entry.isFile() && (publicFile.test(entry.name) ||
        ["CNAME", "robots.txt", "_redirects", "_headers"].includes(entry.name)))) {
    await cp(path.join(root, entry.name), path.join(output, entry.name), {
      recursive: true,
      filter: source => !path.basename(source).startsWith(".")
    });
  }
}
await mkdir(path.join(output, ".well-known"), { recursive: true });
await cp(path.join(root, ".well-known/apple-app-site-association"), path.join(output, ".well-known/apple-app-site-association"));
console.log("Static site ready in dist; server source and tests excluded.");
