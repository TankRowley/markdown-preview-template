import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const route = await readFile(new URL("../app/api/documents/route.ts", import.meta.url), "utf8");
const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");

test("cloud writes keep quota and revision checks in the write statement", () => {
  assert.match(route, /INSERT INTO markdown_documents[\s\S]+WHERE \(SELECT COUNT\(\*\)/);
  assert.match(route, /WHERE id = \? AND owner_email = \? AND revision = \?/);
  assert.match(route, /WHERE id = \? AND owner_email = \? AND progress_revision = \?/);
});

test("the document library is paginated instead of rendering the full quota", () => {
  assert.match(route, /LIMIT \? OFFSET \?/);
  assert.match(page, /className="cloud-pagination"/);
  assert.match(page, /pageSize: "50"/);
});

test("document replacement and mobile action labels remain visible in the UI contract", () => {
  assert.match(page, /role="alertdialog"/);
  assert.match(page, /保存せず切り替え/);
  assert.match(page, /<span>移動<\/span>/);
  assert.match(css, /@media \(max-width: 700px\)/);
  assert.match(css, /\.cloud-file-actions button span \{ display: inline; \}/);
});
