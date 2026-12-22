import { statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

export type ForbiddenImport = { file: string; specifier: string };
export type PublicationAudit = { forbidden: ForbiddenImport[]; cycles: string[][] };

type Reference = { specifier: string; resolved: string; typeOnly: boolean };

const RESOLVE_EXTENSIONS = [".ts", ".tsx", ".astro", ".js", ".mjs"];

function isInside(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(root + path.sep);
}

function isFile(candidate: string): boolean {
  try {
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function executableParts(file: string, source: string): string[] {
  if (path.extname(file) !== ".astro") return [source];
  const parts: string[] = [];
  if (source.startsWith("---")) {
    const end = source.indexOf("\n---", 3);
    if (end >= 0) parts.push(source.slice(3, end));
  }

  // Astro 默认处理这些 script；JSON 数据块和 is:inline 不进入构建模块图。
  const executableTypes = new Set([
    "module",
    "text/javascript",
    "application/javascript",
    "text/ecmascript",
    "application/ecmascript",
    "text/typescript",
    "application/typescript",
  ]);
  const withoutComments = source.replace(/<!--[\s\S]*?-->/g, "");
  for (const match of withoutComments.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attributes = match[1];
    if (/\bis:inline\b/i.test(attributes)) continue;
    const typeMatch = attributes.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const type = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? "").toLowerCase();
    if (type && !executableTypes.has(type)) continue;
    parts.push(match[2]);
  }
  return parts;
}

function resolveBase(root: string, file: string, specifier: string): string | null {
  if (specifier.startsWith("@/")) return path.resolve(root, "src", specifier.slice(2));
  if (specifier.startsWith(".")) return path.resolve(path.dirname(file), specifier);
  if (specifier === "scripts" || specifier.startsWith("scripts/")) return path.resolve(root, specifier);
  return null;
}

function resolveExistingModule(base: string, sources: ReadonlyMap<string, string>): string | null {
  const candidates = [base];
  const extension = path.extname(base);
  if (!RESOLVE_EXTENSIONS.includes(extension)) {
    for (const suffix of RESOLVE_EXTENSIONS) candidates.push(base + suffix);
  } else if (extension === ".js" || extension === ".mjs") {
    const stem = base.slice(0, -extension.length);
    candidates.push(stem + ".ts", stem + ".tsx");
  }
  for (const suffix of RESOLVE_EXTENSIONS) candidates.push(path.join(base, `index${suffix}`));
  // 合成测试只提供内存源码；真实扫描再回退到文件系统。
  return candidates.find((candidate) => sources.has(candidate)) ?? candidates.find(isFile) ?? null;
}

function references(root: string, file: string, source: string): Reference[] {
  const extension = path.extname(file);
  const scriptKind = extension === ".tsx" ? ts.ScriptKind.TSX : extension === ".ts" || extension === ".astro" ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const trees = executableParts(file, source).map((part, index) =>
    ts.createSourceFile(`${file}#${index}`, part, ts.ScriptTarget.Latest, true, scriptKind)
  );
  const output: Reference[] = [];

  const add = (specifierNode: ts.Node | undefined, typeOnly = false) => {
    if (!specifierNode || (!ts.isStringLiteral(specifierNode) && !ts.isNoSubstitutionTemplateLiteral(specifierNode))) return;
    const specifier = specifierNode.text;
    const resolved = resolveBase(root, file, specifier);
    if (resolved) output.push({ specifier, resolved, typeOnly });
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) add(node.moduleSpecifier, node.importClause?.isTypeOnly ?? false);
    else if (ts.isExportDeclaration(node)) add(node.moduleSpecifier, node.isTypeOnly);
    else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) add(node.arguments[0]);
    ts.forEachChild(node, visit);
  };
  for (const tree of trees) visit(tree);
  return output;
}

function canonicalCycle(cycle: string[]): string {
  const core = cycle.slice(0, -1);
  const rotations = core.map((_, index) => [...core.slice(index), ...core.slice(0, index)]);
  const best = rotations.sort((a, b) => a.join("\0").localeCompare(b.join("\0")))[0];
  return JSON.stringify([...best, best[0]]);
}

export function dependencyCycles(graph: ReadonlyMap<string, readonly string[]>): string[][] {
  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];
  const stackIndex = new Map<string, number>();
  const seen = new Set<string>();
  const cycles: string[][] = [];

  const visit = (node: string) => {
    state.set(node, "visiting");
    stackIndex.set(node, stack.length);
    stack.push(node);
    for (const dependency of [...(graph.get(node) ?? [])].sort()) {
      if (state.get(dependency) === "visiting") {
        const start = stackIndex.get(dependency);
        if (start === undefined) continue;
        const cycle = [...stack.slice(start), dependency];
        const key = canonicalCycle(cycle);
        if (!seen.has(key)) {
          seen.add(key);
          cycles.push(cycle);
        }
      } else if (!state.has(dependency)) {
        visit(dependency);
      }
    }
    stack.pop();
    stackIndex.delete(node);
    state.set(node, "done");
  };

  for (const node of [...graph.keys()].sort()) {
    if (!state.has(node)) visit(node);
  }
  return cycles;
}

export function auditPublicationSources(rootInput: string, sourcesInput: ReadonlyMap<string, string>): PublicationAudit {
  const root = path.resolve(rootInput);
  const srcRoot = path.join(root, "src");
  const scriptsRoot = path.join(root, "scripts");
  const sources = new Map([...sourcesInput].map(([file, source]) => [path.resolve(file), source]));
  const forbidden: ForbiddenImport[] = [];
  const graph = new Map<string, string[]>();

  for (const [file, source] of sources) {
    const dependencies = new Set<string>();
    for (const reference of references(root, file, source)) {
      if (reference.typeOnly) continue;
      if (isInside(scriptsRoot, reference.resolved)) {
        forbidden.push({ file, specifier: reference.specifier });
        continue;
      }
      if (!isInside(srcRoot, reference.resolved)) continue;
      const resolved = resolveExistingModule(reference.resolved, sources);
      if (resolved && sources.has(resolved)) dependencies.add(resolved);
    }
    graph.set(file, [...dependencies]);
  }

  return { forbidden, cycles: dependencyCycles(graph) };
}
