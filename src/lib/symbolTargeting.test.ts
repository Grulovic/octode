// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { declarationTargets, symbolTargeting, type NavigationContext } from "./symbolTargeting";
import { matchingEntries, type SearchEntry } from "./searchEverywhere";
const symbol = (qualified: string, path = "app/Models/User.php", kind: SearchEntry["kind"] = "class"): SearchEntry => ({
  qualified, label: qualified.split(/\\|::/).at(-1)!, owner: qualified.includes("::") ? qualified.split("::")[0] : null,
  path: `/project/${path}`, relative: path, root: "/project", kind, line: 4,
});
const php = (text: string): NavigationContext => ({ path: "/project/app/Controller.php", text });
describe("shared symbol targeting", () => {
  it("resolves PHP aliases and applies the same preference to global results", () => {
    const context = php("<?php\nnamespace App;\nuse Domain\\Accounts\\User as Customer;\nnew Customer();");
    const expected = symbol("Domain\\Accounts\\User");
    const unrelated = symbol("Legacy\\User", "legacy/User.php");
    expect(declarationTargets([unrelated, expected], "Customer", context)).toEqual([expected]);
    expect(matchingEntries([unrelated, expected], "customer", 100, context)).toEqual([expected]);
    expect(matchingEntries([unrelated, expected], "user", 100, php("<?php\nnamespace Domain\\Accounts;"))).toEqual([expected, unrelated]);
  });
  it("resolves namespace aliases and relative qualified PHP names", () => {
    const rows = [symbol("Domain\\Players\\User"), symbol("App\\Models\\User", "app/Models/User.php")];
    const context = php("<?php\nnamespace App;\nuse Domain\\Players as Models;\nnew Models\\User();");
    expect(declarationTargets(rows, "Models\\User", { ...context, line: 4, column: 5 })).toEqual([rows[0]]);
    expect(declarationTargets(rows, "Models\\User", { ...php("<?php\nnamespace App;\nnew Models\\User();"), line: 3, column: 5 })).toEqual([rows[1]]);
  });
  it("handles grouped PHP imports, imported functions, and ignores fake imports", () => {
    const context = php("<?php\nnamespace App;\n// use Wrong\\User as Customer;\nuse Domain\\{User as Customer, Team};\nuse function Domain\\greet as hello;\nclass Controller { use SomeTrait; }");
    expect(declarationTargets([symbol("Domain\\User")], "Customer", context)).toHaveLength(1);
    expect(declarationTargets([symbol("Domain\\greet", "greet.php", "function")], "hello", context)).toHaveLength(1);
    expect(declarationTargets([symbol("Wrong\\User")], "Customer", context)).toEqual([]);
  });
  it("targets the enclosing class for this/self/static and imported static calls", () => {
    const text = "<?php\nnamespace App;\nuse Domain\\Store as Storage;\nclass First { function save() {} }\nclass Second {\n function run() { $this->save(); self::save(); Storage::save(); }\n function save() {}\n}";
    const line = text.split("\n")[5];
    const rows = [symbol("App\\First::save", undefined, "function"), symbol("App\\Second::save", undefined, "function"), symbol("Domain\\Store::save", "Store.php", "function")];
    for (const prefix of ["$this->", "self::", "Storage::"]) {
      const context = { ...php(text), line: 6, column: line.indexOf(prefix) + prefix.length + 1 };
      expect(declarationTargets(rows, "save", context)).toEqual([rows[prefix === "Storage::" ? 2 : 1]]);
    }
    expect(declarationTargets(rows, "Missing::save", php(text))).toEqual([]);
    expect(matchingEntries(rows, "Storage::save", 100, php(text))[0]).toBe(rows[2]);
  });
  it("resolves named and default React imports without choosing unrelated components", () => {
    const context = { path: "/project/src/Page.tsx", text: "import { Card as PlayerCard } from './Card.js';\nimport Main from './Main';" };
    const card = symbol("Card", "src/Card.tsx", "function");
    const wrong = symbol("PlayerCard", "legacy/PlayerCard.tsx", "function");
    const main = { ...symbol("Home", "src/Main.tsx", "function"), defaultExport: true };
    expect(declarationTargets([wrong, card], "PlayerCard", context)).toEqual([card]);
    expect(matchingEntries([wrong, card], "playercard", 100, context)[0]).toBe(card);
    expect(symbolTargeting("PlayerCard", context).score(card)).toBe(0);
    expect(declarationTargets([main], "Main", context)).toEqual([main]);
  });
  it("retains ambiguous candidates, excludes unrelated owners, and avoids missing-import false jumps", () => {
    const rows = [symbol("A\\User"), symbol("B\\User", "b/User.php")];
    expect(declarationTargets(rows, "User", php("<?php"))).toHaveLength(2);
    expect(declarationTargets(rows, "User", php("<?php use Missing\\User;"))).toEqual([]);
    expect(declarationTargets(rows, "B\\User", php("<?php"))).toEqual([rows[1]]);
    expect(declarationTargets(rows, "C\\User", php("<?php"))).toEqual([]);
  });
  it("uses file declarations to rank imported files without changing category ordering", () => {
    const preferred = symbol("Domain\\User", "domain/User.php");
    const other = symbol("Legacy\\User", "legacy/User.php");
    const files = [other, preferred].map((entry) => ({ ...entry, label: "User.php", kind: "file" as const, qualified: undefined }));
    const results = matchingEntries([...files, other, preferred], "user", 100, php("<?php use Domain\\User;"));
    expect(results).toEqual([files[1], files[0], preferred, other]);
  });
});
