// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { laravelLiteral } from "./laravelNavigation";
function lookup(text: string, query: string, path = "/app/Controller.php") {
  const offset = text.indexOf(query);
  const prefix = text.slice(0, offset);
  return laravelLiteral(query, { path, text, line: prefix.split("\n").length, column: prefix.split("\n").at(-1)!.length + 1 });
}
describe("literal Laravel navigation", () => {
  it("recognizes first string arguments including multiline calls, facades, and Blade", () => {
    for (const [code, kind, query] of [
      ["config('services.stripe.key')", "config", "services.stripe.key"],
      ["\\config(\n /* comment */ 'services.stripe.key', null)", "config", "services.stripe.key"],
      ["Config::get('services.stripe')", "config", "services.stripe"],
      ["__('messages.welcome')", "translation", "messages.welcome"],
      ["trans('messages.welcome')", "translation", "messages.welcome"],
      ["trans_choice('messages.count', 2)", "translation", "messages.count"],
      ["Lang::get('Welcome home')", "translation", "Welcome home"],
      ["view('players.show', [])", "view", "players.show"],
      ["View::make('players.show')", "view", "players.show"],
      ["{{ __('messages.welcome') }}", "translation", "messages.welcome"],
    ]) expect(lookup(code, query, "/app/view.blade.php")).toEqual({ kind, query });
  });
  it("refuses comments, arbitrary strings, dynamic names, default arguments, and unrelated methods", () => {
    for (const text of [
      "// config('services.key')", "# config('services.key')", "/* config('services.key') */",
      "config(/* 'services.key' */ $key)", "$x = 'services.key';",
      "$x = `config('services.key')`;", "$x->config('services.key')",
      "Other::config('services.key')", "config($name, 'services.key')",
      "config('services.key' . $suffix)", 'config("services.key$variable")',
    ]) expect(lookup(text, "services.key")).toBeUndefined();
    expect(lookup("config('services.key')", "services.key", "/app/main.ts")).toBeUndefined();
  });
});
