import { readFileSync } from "node:fs";
import ts from "typescript";

export const publicOperatorFunctions = new URL(
  "./public-convex-operators.json",
  import.meta.url,
);
const contract = new URL(
  "../../tests/fixtures/public-function-contract.json",
  import.meta.url,
);

const generatedApi = /(?:^|\/)_generated\/api(?:\.[jt]s)?$/;
const convexCli = /\bconvex[ \t]+run[ \t]+["']?([\w/-]+:[\w$]+)(?=[\s"']|$)/g;
const scriptMethods = new Set(["query", "mutation", "action"]);
const productionScripts =
  /^scripts\/(?:correct-fg1-|expand-fg1-|import-(?:fg1|pd)-).*production\.mjs$/;

function literal(node) {
  return node && ts.isStringLiteralLike(node) ? node.text : undefined;
}

function memberPath(node) {
  if (ts.isIdentifier(node)) return [node.text];
  if (ts.isPropertyAccessExpression(node)) {
    return [...memberPath(node.expression), node.name.text];
  }
  if (ts.isElementAccessExpression(node)) {
    const key = literal(node.argumentExpression);
    if (key !== undefined) return [...memberPath(node.expression), key];
  }
  return [];
}

function importedApi(source) {
  const names = new Set();
  const namespaces = new Set();
  const factories = new Set();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const specifier = literal(statement.moduleSpecifier);
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    if (!specifier || !bindings || clause.isTypeOnly) continue;
    if (ts.isNamespaceImport(bindings) && generatedApi.test(specifier)) {
      namespaces.add(bindings.name.text);
    }
    if (!ts.isNamedImports(bindings)) continue;
    for (const binding of bindings.elements) {
      if (binding.isTypeOnly) continue;
      const original = (binding.propertyName ?? binding.name).text;
      if (generatedApi.test(specifier) && original === "api") {
        names.add(binding.name.text);
      }
      if (
        specifier === "convex/server" &&
        original === "makeFunctionReference"
      ) {
        factories.add(binding.name.text);
      }
    }
  }
  return { names, namespaces, factories };
}

function apiMembers(node, roots, namespaces) {
  const [root, ...members] = memberPath(node);
  if (roots.has(root)) return [...roots.get(root), ...members];
  if (namespaces.has(root) && members[0] === "api") return members.slice(1);
}

function scriptArgument(file, node, factories) {
  const parts = memberPath(node.expression);
  const last = parts.at(-1);
  if (
    (parts.length === 1 && factories.has(last)) ||
    (parts.length > 1 && scriptMethods.has(last)) ||
    (file === "scripts/seed-local-test.mjs" && parts.join(".") === "run")
  ) {
    return literal(node.arguments[0]);
  }
  if (productionScripts.test(file) && parts.join(".") === "call") {
    return literal(node.arguments[1]);
  }
  const [command, args] = node.arguments;
  if (
    literal(command) === "convex" &&
    args &&
    ts.isArrayLiteralExpression(args)
  ) {
    const run = args.elements.findIndex((item) => literal(item) === "run");
    if (run !== -1) return literal(args.elements[run + 1]);
  }
}

export function convexReferences(file, text, publicNames) {
  const references = new Set();
  const addReference = (name) => {
    if (publicNames.has(name)) references.add(name);
  };
  if (file.endsWith(".sh")) {
    for (const line of text.replace(/\\\r?\n/g, " ").split("\n")) {
      if (line.trimStart().startsWith("#")) continue;
      for (const [, name] of line.matchAll(convexCli)) addReference(name);
    }
    return references;
  }
  const script = file.startsWith("scripts/");
  if (!script && !text.includes("_generated/api")) return references;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const { names, namespaces, factories } = importedApi(source);
  const roots = new Map([...names].map((name) => [name, []]));
  // Client adapters often name a generated namespace at module scope first.
  for (const statement of source.statements) {
    if (
      !ts.isVariableStatement(statement) ||
      !(statement.declarationList.flags & ts.NodeFlags.Const)
    )
      continue;
    for (const { name, initializer } of statement.declarationList
      .declarations) {
      if (!initializer || !ts.isIdentifier(name)) continue;
      const path = apiMembers(initializer, roots, namespaces);
      if (path) roots.set(name.text, path);
    }
  }
  const visit = (node) => {
    // A type-level typeof api.foo.bar does not invoke or expose a reference.
    if (ts.isTypeNode(node)) return;
    if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)
    ) {
      const members = apiMembers(node, roots, namespaces);
      if (members && members.length >= 2) {
        const name = members.pop();
        addReference(`${members.join("/")}:${name}`);
      }
    } else if (script && ts.isCallExpression(node)) {
      addReference(scriptArgument(file, node, factories));
    } else if (script && ts.isArrayLiteralExpression(node)) {
      // Literal argv arrays used by execFile/spawn: ["convex", "run", "m:f"].
      const argv = node.elements.map(literal);
      for (let index = 0; index + 2 < argv.length; index += 1) {
        if (argv[index] === "convex" && argv[index + 1] === "run")
          addReference(argv[index + 2]);
      }
    } else if (script && ts.isStringLiteralLike(node)) {
      // Shell command strings passed to the script runner.
      for (const [, name] of node.text.matchAll(convexCli)) addReference(name);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return references;
}

export function publicCallerStatus(files, operators, snapshot) {
  // The public-function-contract integration suite compares this inventory
  // with the registered functions and prevents a new registration escaping it.
  const publicNames = new Set(
    Object.keys(snapshot).filter(
      (name) => snapshot[name].visibility === "public",
    ),
  );
  const called = new Set();
  const applicationCalls = new Set();
  for (const [file, text] of files) {
    for (const name of convexReferences(file, text, publicNames)) {
      called.add(name);
      if (!file.startsWith("scripts/")) applicationCalls.add(name);
    }
  }
  const uncalled = [...publicNames].filter((name) => !called.has(name));
  return {
    uncalled,
    violations: uncalled.filter((name) => !Object.hasOwn(operators, name)),
    stale: Object.keys(operators).filter(
      (name) =>
        !publicNames.has(name) ||
        applicationCalls.has(name) ||
        (called.has(name) && operators[name].startsWith("no caller on ")),
    ),
  };
}

export function scanPublicCallers(
  files,
  operators,
  snapshot = JSON.parse(readFileSync(contract, "utf8")),
) {
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
  const source = files
    .filter((file) => !/^scripts\/[^/]+-preview\//.test(file))
    .map((file) => [file, readFileSync(file, "utf8")]);
  source.push(["scripts/package.json.sh", Object.values(scripts).join("\n")]);
  return publicCallerStatus(source, operators, snapshot);
}
