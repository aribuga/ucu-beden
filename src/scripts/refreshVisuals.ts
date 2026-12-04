import { runVisualRefresh } from "../lib/visualRefresh";

const args = process.argv.slice(2);
const supported = /^(?:--request=[a-z0-9][a-z0-9-]{0,59}|--dry-run|--checkpoint-git)$/u;
async function main() {
  if (args.some(arg => !supported.test(arg)) || new Set(args.map(arg => arg.split("=")[0])).size !== args.length) {
    throw new Error("Unknown, incomplete or duplicate refresh option");
  }
  const requestId = args.find(arg => arg.startsWith("--request="))?.slice("--request=".length);
  if (!requestId) throw new Error("Use --request=REVIEWED_REQUEST_ID");
  const result = await runVisualRefresh({ requestId, dryRun: args.includes("--dry-run"), checkpointGit: args.includes("--checkpoint-git") });
  console.log(JSON.stringify(result, null, 2));
  if (result.failed) process.exitCode = 1;
}
main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
