/** Read-only source inventory; candidates are not automatically defects. */
import ts from "typescript";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
const rows = [];
let files = 0;
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "__tests__") walk(p);
    } else if (/\.(tsx?|m?jsx?|mts)$/.test(entry.name) && !/\.(test|spec)\.[^.]+$/.test(entry.name)) scan(p);
  }
}
function scan(file) {
  files++;
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const aliases = new Map();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || statement.moduleSpecifier.text !== "next/cache") continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const item of bindings.elements) aliases.set(item.name.text, item.propertyName?.text || item.name.text);
    }
  }
  const functions = [];
  function visit(node) {
    const isFunction = ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node);
    if (isFunction) {
      const name = node.name?.getText(source) ?? ((ts.isVariableDeclaration(node.parent) || ts.isPropertyAssignment(node.parent)) ? node.parent.name.getText(source) : "anonymous");
      functions.push(name);
    }
    if (ts.isCallExpression(node)) {
      const expression = node.expression;
      let kind;
      if (ts.isIdentifier(expression)) {
        const name = aliases.get(expression.text) ?? expression.text;
        if (["revalidatePath", "revalidateTag", "updateTag"].includes(name) || (name === "refresh" && aliases.has(expression.text))) kind = name;
      }
      if (ts.isPropertyAccessExpression(expression)) {
        const receiver = expression.expression.getText(source);
        if (expression.name.text === "refresh" && /router/i.test(receiver)) kind = "router.refresh";
        if (expression.name.text === "reload" && /location/.test(receiver)) kind = "location.reload";
      }
      if (kind) rows.push({
        path: file.split(path.sep).join("/"), line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        kind, fn: functions.join(" > "),
      });
    }
    ts.forEachChild(node, visit);
    if (isFunction) functions.pop();
  }
  visit(source);
}
walk("src");
rows.sort((a,b)=>a.path.localeCompare(b.path)||a.line-b.line);
const counts = {};
for (const row of rows) counts[row.kind] = (counts[row.kind] ?? 0) + 1;
const summary = { files, affectedFiles: new Set(rows.map(row=>row.path)).size, calls: rows.length, counts };
console.log(JSON.stringify(process.argv.includes("--json") ? {summary, rows} : summary, null, 2));
