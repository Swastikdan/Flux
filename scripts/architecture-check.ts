/// Architecture guard: one-way dependencies across the Flux monorepo.
///
/// Rules (AGENTS.md):
///   apps/*     -> packages/*        only
///   packages/* -> packages/*        only, acyclic
///   no app imports another app, no package imports an app.
///   alias-enabled projects import their own src through `@/`.
///   Rust modules reach ancestors through `crate::`, never `super::super`.
///
/// Checks both declared workspace dependencies and source import specifiers,
/// so a stray relative path is caught as well as a package.json edge.
///
///   bun scripts/architecture-check.ts        # exit 1 on a violation
///   bun scripts/architecture-check.ts --json # machine-readable
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { API } from "typescript/unstable/async";
import {
  isCallExpression,
  isExportDeclaration,
  isExternalModuleReference,
  isIdentifier,
  isImportDeclaration,
  isImportTypeNode,
  isLiteralTypeNode,
  isStringLiteralLikeNode,
  SyntaxKind,
  type Node,
  type SourceFile,
} from "typescript/unstable/ast";

const root = resolve(import.meta.dir, "..");
const json = process.argv.includes("--json");
const workspaces = ["apps", "packages"] as const;
const apps = readdirSync(join(root, "apps")).filter((name) =>
  existsSync(join(root, "apps", name, "package.json")),
);
const packages = readdirSync(join(root, "packages")).filter((name) =>
  existsSync(join(root, "packages", name, "package.json")),
);

const appPackages = new Map(apps.map((name) => [packageJson(join(root, "apps", name)).name!, name]));
const workspacePackages = new Set(
  packages.map((name) => JSON.parse(readFileSync(join(root, "packages", name, "package.json"), "utf8")).name),
);

interface Violation {
  file: string;
  rule: string;
  detail: string;
}

const violations: Violation[] = [];

function packageJson(dir: string): { name?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> } {
  return JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
}

function sourceFiles(dir: string, extension = /\.(?:tsx?|mts|cts|jsx?|mjs|cjs)$/): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "android" || entry.name === "dist") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full, extension));
    else if (extension.test(entry.name)) out.push(full);
  }
  return out;
}

function importsOf(source: SourceFile): string[] {
  const imports: string[] = [];
  function visit(node: Node): void {
    let specifier: Node | undefined;
    if (isImportDeclaration(node) || isExportDeclaration(node)) {
      specifier = node.moduleSpecifier;
    } else if (isExternalModuleReference(node)) {
      specifier = node.expression;
    } else if (isImportTypeNode(node) && isLiteralTypeNode(node.argument)) {
      specifier = node.argument.literal;
    } else if (isCallExpression(node)) {
      const callee = node.expression;
      if (callee.kind === SyntaxKind.ImportKeyword || (isIdentifier(callee) && callee.text === "require")) {
        specifier = node.arguments[0];
      }
    }
    if (specifier && isStringLiteralLikeNode(specifier)) imports.push(specifier.text);
    node.forEachChild(visit);
  }
  visit(source);
  return imports;
}

type Alias = { prefix: string; dir: string };
type SourceGroup = { aliases: Alias[]; files: string[]; scope?: "app" | "package"; name?: string };

function checkImport(file: string, specifier: string, aliases: Alias[], scope?: "app" | "package", name?: string) {
  const rel = relative(root, file);
  let targetApp: string | undefined;
  if (/^\.\.?(?:\/|$)/.test(specifier)) {
    const target = resolve(dirname(file), specifier);
    for (const { dir, prefix } of aliases) {
      if (target !== dir && !target.startsWith(dir + "/")) continue;
      violations.push({
        file: rel,
        rule: `use ${prefix} alias`,
        detail: `${specifier} -> ${prefix}${relative(dir, target)}`,
      });
    }
    targetApp = apps.find((app) => target.startsWith(join(root, "apps", app) + "/"));
  } else {
    targetApp = [...appPackages].find(([pkg]) => specifier === pkg || specifier.startsWith(pkg + "/"))?.[1];
  }
  if (scope && targetApp && (scope === "package" || targetApp !== name)) {
    violations.push({ file: rel, rule: `${scope} -> app`, detail: specifier });
  }
}

const generatedRouteTree = join(root, "apps/web/src/routeTree.gen.ts");
const aliasApps = new Set(["web", "mobile", "nitro-flux"]);
const sourceGroups: SourceGroup[] = [
  ...apps.map<SourceGroup>((name) => {
    const dir = join(root, "apps", name);
    return {
      scope: "app",
      name,
      aliases: aliasApps.has(name) ? [{ prefix: "@/", dir: join(dir, "src") }] : [],
      files: ["src", "tests"].flatMap((folder) => sourceFiles(join(dir, folder))).filter((file) => file !== generatedRouteTree),
    };
  }),
  ...packages.map<SourceGroup>((name) => ({
    scope: "package",
    name,
    aliases: [],
    files: sourceFiles(join(root, "packages", name, "src")),
  })),
  {
    aliases: [{ prefix: "@/", dir: join(root, "services/sync/src") }],
    files: ["src", "tests", "scripts"].flatMap((folder) => sourceFiles(join(root, "services/sync", folder))),
  },
  {
    aliases: [
      { prefix: "@scripts/", dir: join(root, "scripts") },
      { prefix: "@/", dir: join(root, "apps/mobile/src") },
    ],
    files: ["scripts", "apps/mobile/scripts"].flatMap((dir) => sourceFiles(join(root, dir), /\.(?:ts|mts|cts)$/)),
  },
];

// Parse real imports, including type-only imports, without scanning comments or string contents.
const api = new API({ cwd: root });
try {
  const snapshot = await api.updateSnapshot({ openFiles: sourceGroups.flatMap(({ files }) => files) });
  for (const group of sourceGroups) {
    const sources = await Promise.all(group.files.map(async (file) => {
      const project = await snapshot.getDefaultProjectForFile(file);
      const source = await project?.program.getSourceFile(file);
      if (!source) throw new Error(`Could not parse ${relative(root, file)}`);
      return source;
    }));
    for (const [index, source] of sources.entries()) {
      for (const specifier of importsOf(source)) {
        checkImport(group.files[index], specifier, group.aliases, group.scope, group.name);
      }
    }
  }
} finally {
  await api.close();
}

const webSource = join(root, "apps/web/src");
for (const file of sourceFiles(webSource, /\.css$/)) {
  const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, specifier] of css.matchAll(/@import\s+(?:url\(\s*)?["']([^"']+)["']/g)) {
    checkImport(file, specifier, [{ prefix: "@/", dir: webSource }]);
  }
}

// Rust has no `@/`; `crate::` is its equivalent. `super::` stays for the
// parent module (siblings and `mod tests`), but climbing two levels does not.
function rustFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...rustFiles(full));
    else if (entry.name.endsWith(".rs")) out.push(full);
  }
  return out;
}
for (const scope of workspaces) {
  for (const name of readdirSync(join(root, scope))) {
    for (const file of rustFiles(join(root, scope, name, "src"))) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        if (/\bsuper::super\b/.test(line) && !line.trimStart().startsWith("//")) {
          violations.push({ file: `${relative(root, file)}:${index + 1}`, rule: "use crate:: path", detail: line.trim() });
        }
      });
    }
  }
}

// Shared packages must stay platform-neutral: they run in the browser, Metro,
// and Bun at once, so no Node built-ins and no Bun globals in their source.
for (const name of packages) {
  if (name === "tsconfig") continue;
  for (const file of sourceFiles(join(root, "packages", name, "src"))) {
    const code = readFileSync(file, "utf8");
    const rel = relative(root, file);
    if (/\bfrom\s+["']node:|\brequire\s*\(\s*["']node:|\bBun\./.test(code)) {
      violations.push({ file: rel, rule: "package is platform-neutral", detail: "node:/Bun usage" });
    }
  }
}

// Declared edges: apps must not depend on apps; packages must not depend on apps.
for (const name of apps) {
  const pkg = packageJson(join(root, "apps", name));
  for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
    if (appPackages.has(dep)) {
      violations.push({ file: `apps/${name}/package.json`, rule: "app -> app", detail: dep });
    }
  }
}
for (const name of packages) {
  const pkg = packageJson(join(root, "packages", name));
  for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
    if (appPackages.has(dep)) {
      violations.push({ file: `packages/${name}/package.json`, rule: "package -> app", detail: dep });
    }
  }
}

// packages/api-client is the leaf: it must not depend on another workspace package.
{
  const pkg = packageJson(join(root, "packages", "api-client"));
  for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
    if (workspacePackages.has(dep) && dep !== "@flux/tsconfig") {
      violations.push({ file: "packages/api-client/package.json", rule: "leaf package", detail: dep });
    }
  }
}

// Package graph must stay acyclic.
{
  const graph = new Map<string, string[]>();
  for (const name of packages) {
    const pkg = packageJson(join(root, "packages", name));
    graph.set(
      pkg.name!,
      Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((dep) => workspacePackages.has(dep)),
    );
  }
  const state = new Map<string, "visiting" | "done">();
  const visit = (node: string, trail: string[]) => {
    if (state.get(node) === "visiting") {
      violations.push({
        file: "packages/*",
        rule: "package cycle",
        detail: [...trail, node].join(" -> "),
      });
      return;
    }
    if (state.get(node) === "done") return;
    state.set(node, "visiting");
    for (const dep of graph.get(node) ?? []) visit(dep, [...trail, node]);
    state.set(node, "done");
  };
  for (const name of graph.keys()) visit(name, []);
}

const report = { ok: violations.length === 0, violations };
if (json) {
  console.log(JSON.stringify(report, null, 2));
} else if (violations.length) {
  console.log(`Architecture violations (${violations.length}):`);
  for (const violation of violations) {
    console.log(`  ✗ ${violation.file}: ${violation.rule} — ${violation.detail}`);
  }
} else {
  console.log(
    `Architecture ok: ${apps.length} apps, ${packages.length} packages, one-way dependencies, no app-to-app edges, no package cycles, aliased imports.`,
  );
}
process.exit(violations.length ? 1 : 0);
