import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const REGISTER_FAKES = fileURLToPath(new URL("./task10-register-fakes.mjs", import.meta.url));

type TestContext = { after: (cleanup: () => unknown) => void };

/** Run the real entrypoint from an isolated root so tests never write repository content. */
export async function makeScriptSandbox(t: TestContext): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "zorotreeking-task10-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp(path.join(REPO_ROOT, "scripts"), path.join(root, "scripts"), {
    recursive: true,
    filter: (source) => !source.includes("__pycache__"),
  });
  await mkdir(path.join(root, "src", "lib"), { recursive: true });
  await cp(
    path.join(REPO_ROOT, "src", "lib", "canonical-url.ts"),
    path.join(root, "src", "lib", "canonical-url.ts"),
  );
  await writeFile(path.join(root, "package.json"), '{"type":"module","private":true}\n');
  await symlink(path.join(REPO_ROOT, "node_modules"), path.join(root, "node_modules"), "dir");
  return root;
}

export function runTypeScriptEntry(
  root: string,
  script: string,
  args: string[] = [],
  options: { fakeTarget?: "digest" | "translate"; env?: Record<string, string>; timeout?: number } = {},
) {
  const fakeImports = options.fakeTarget ? ["--import", REGISTER_FAKES] : [];
  return spawnSync(process.execPath, ["--import", "tsx", ...fakeImports, script, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: options.timeout ?? 30_000,
    env: {
      ...process.env,
      PYTHONDONTWRITEBYTECODE: "1",
      ...(options.fakeTarget ? { TASK10_FAKE_TARGET: options.fakeTarget } : {}),
      ...options.env,
    },
  });
}

export function commandOutput(result: ReturnType<typeof runTypeScriptEntry>): string {
  return `${result.stdout ?? ""}\n${result.stderr ?? ""}\n${result.error?.message ?? ""}`;
}
