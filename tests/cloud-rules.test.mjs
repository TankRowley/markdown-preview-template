import assert from "node:assert/strict";
import test from "node:test";

import {
  buildDocumentListFilter,
  parseDocumentPage,
  parseDocumentPageSize,
  progressRetryDelay,
  shouldConfirmDocumentSwitch,
} from "../app/lib/cloud-rules.mjs";

test("document pages are bounded for mobile-friendly batches", () => {
  assert.equal(parseDocumentPage(null), 1);
  assert.equal(parseDocumentPage("-3"), 1);
  assert.equal(parseDocumentPage("4"), 4);
  assert.equal(parseDocumentPageSize(null), 50);
  assert.equal(parseDocumentPageSize("2"), 10);
  assert.equal(parseDocumentPageSize("500"), 100);
});

test("document filters stay parameterized and escape LIKE wildcards", () => {
  const filtered = buildDocumentListFilter("reader@example.com", "100%_Java", "folder-1");
  assert.equal(
    filtered.where,
    "owner_email = ? AND name LIKE ? ESCAPE '\\' AND folder_id = ?",
  );
  assert.deepEqual(filtered.bindings, [
    "reader@example.com",
    "%100\\%\\_Java%",
    "folder-1",
  ]);

  const unfiled = buildDocumentListFilter("reader@example.com", "", "unfiled");
  assert.equal(unfiled.where, "owner_email = ? AND folder_id IS NULL");
});

test("position retries back off but remain bounded", () => {
  assert.equal(progressRetryDelay(0), 250);
  assert.equal(progressRetryDelay(1), 1_500);
  assert.equal(progressRetryDelay(3), 6_000);
  assert.equal(progressRetryDelay(20), 30_000);
});

test("document switching warns only when content could be lost", () => {
  assert.equal(shouldConfirmDocumentSwitch(false, null, true), false);
  assert.equal(shouldConfirmDocumentSwitch(true, null, false), true);
  assert.equal(shouldConfirmDocumentSwitch(false, "doc-1", true), true);
  assert.equal(shouldConfirmDocumentSwitch(false, "doc-1", false), false);
});
