export const DEFAULT_DOCUMENT_PAGE_SIZE = 50;
export const MAX_DOCUMENT_PAGE_SIZE = 100;

function nonNegativeInteger(value, fallback = 0) {
  if (value === null || value === undefined || value === "") return fallback;
  const raw = typeof value === "number" ? value : Number(value);
  return Number.isInteger(raw) && raw >= 0 ? raw : fallback;
}

export function parseDocumentPage(value) {
  return Math.max(1, nonNegativeInteger(value, 1));
}

export function parseDocumentPageSize(value) {
  return Math.min(
    MAX_DOCUMENT_PAGE_SIZE,
    Math.max(10, nonNegativeInteger(value, DEFAULT_DOCUMENT_PAGE_SIZE)),
  );
}

export function buildDocumentListFilter(ownerKey, queryValue, folderValue) {
  const query = String(queryValue ?? "").trim().slice(0, 80);
  const folder = String(folderValue ?? "all").trim().slice(0, 100);
  const conditions = ["owner_email = ?"];
  const bindings = [ownerKey];

  if (query) {
    conditions.push("name LIKE ? ESCAPE '\\'");
    bindings.push(`%${query.replace(/[\\%_]/g, "\\$&")}%`);
  }
  if (folder === "unfiled") {
    conditions.push("folder_id IS NULL");
  } else if (folder && folder !== "all") {
    conditions.push("folder_id = ?");
    bindings.push(folder);
  }

  return {
    query,
    folder,
    where: conditions.join(" AND "),
    bindings,
  };
}

export function progressRetryDelay(attempt) {
  if (attempt <= 0) return 250;
  return Math.min(30_000, 1_500 * (2 ** (attempt - 1)));
}

export function shouldConfirmDocumentSwitch(localUnsaved, activeCloudId, isCloudDirty) {
  return Boolean(localUnsaved || (activeCloudId && isCloudDirty));
}
