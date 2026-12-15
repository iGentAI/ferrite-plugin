// @ts-check
// The rules .github/check-cli-citations.mjs applies, against a small made-up
// CLI. The check itself runs in the starter job, where the pinned CLI is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { check, commandLines } from "../check-cli-citations.mjs";

/** @type {Record<string, string>} */
const HELP = {
  "": "Demo\n\nCommands:\n  deploy   Deploy\n  secrets  Secrets\n\nOptions:\n  -h, --help\n",
  deploy: "Commands:\n  resume  Resume\n\nOptions:\n      --force\n          Rebuild\n  -h, --help\n",
  "deploy resume": "Options:\n      --attempt <ATTEMPT>\n",
  secrets: "Commands:\n  set  Set\n\nOptions:\n  -h, --help\n",
  "secrets set": "Arguments:\n  <NAME>\n\nOptions:\n      --value-file <PATH>\n",
};
const judged = (/** @type {string} */ text, unlisted = new Map()) =>
  check([{ file: "a.md", text }], (path) => HELP[path.join(" ")], unlisted).problems;

test("real commands, placeholders, arguments and pipes are accepted", () => {
  assert.deepEqual(judged([
    "Run `ferrite deploy --force`, `ferrite deploy resume --attempt ID` or `ferrite <command>`.",
    "```sh",
    'printf %s "$VALUE" | ferrite secrets set api_key   # not --a-flag',
    "```",
  ].join("\n")), []);
  assert.equal(commandLines("`a | ferrite deploy && ferrite secrets`").length, 2);
});

test("an unknown command or flag is reported where it is cited", () => {
  assert.deepEqual(judged("ok\n`ferrite launch`"), ["a.md:2: the CLI lists no `ferrite launch`"]);
  assert.deepEqual(judged("`ferrite deploy undo`"), ["a.md:1: the CLI lists no `ferrite deploy undo`"]);
  assert.deepEqual(judged("```\nferrite deploy --for\n```"), ["a.md:2: `ferrite deploy` has no --for"]);
});

test("an exception holds only while it is cited and unlisted", () => {
  const retired = new Map([["launch", "retired"]]);
  assert.deepEqual(judged("Never run `ferrite launch --now`.", retired), []);
  assert.match(judged("nothing", retired)[0], /remove it from UNLISTED/);
  assert.match(judged("`ferrite deploy`", new Map([["deploy", "stale"]]))[0], /remove it from UNLISTED/);
});
