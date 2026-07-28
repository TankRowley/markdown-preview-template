import { getChatGPTUser } from "../../chatgpt-auth";
import { getD1 } from "../../../db";
import {
  buildDocumentListFilter,
  parseDocumentPage,
  parseDocumentPageSize,
} from "../../lib/cloud-rules.mjs";

export const dynamic = "force-dynamic";

const MAX_DOCUMENT_BYTES = 1_000_000;
const MAX_DOCUMENTS = 2_000;
const MAX_TOTAL_BYTES = 200_000_000;
const COMPLETED_PROGRESS = 98;

type DocumentRow = {
  id: string;
  name: string;
  content: string;
  content_bytes: number;
  folder_id: string | null;
  reading_progress: number;
  max_reading_progress: number;
  reading_anchor: string | null;
  reading_anchor_ratio: number;
  progress_updated_at: string | null;
  completed_at: string | null;
  last_opened_at: string | null;
  revision: number;
  progress_revision: number;
  created_at: string;
  updated_at: string;
};

type ReadingPosition = {
  progress: number;
  anchorId: string | null;
  anchorRatio: number;
};

function normalizeName(value: unknown) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return "無題.md";
  const safe = raw.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 120);
  return /\.md$/i.test(safe) ? safe : `${safe}.md`;
}

function parseContent(value: unknown) {
  return typeof value === "string" ? value : "";
}

function contentByteLength(content: string) {
  return new TextEncoder().encode(content).length;
}

function contentError(content: string) {
  if (!content.trim()) return "Markdown本文を入力してください";
  if (contentByteLength(content) > MAX_DOCUMENT_BYTES) {
    return "1MB以下のMarkdownを保存してください";
  }
  return null;
}

function parseReadingPosition(value: unknown): ReadingPosition {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const progressValue = typeof raw.progress === "number" && Number.isFinite(raw.progress) ? raw.progress : 0;
  const ratioValue = typeof raw.anchorRatio === "number" && Number.isFinite(raw.anchorRatio) ? raw.anchorRatio : 0;
  const anchorValue = typeof raw.anchorId === "string" ? raw.anchorId.trim().slice(0, 200) : "";
  return {
    progress: Math.round(Math.min(100, Math.max(0, progressValue))),
    anchorId: anchorValue || null,
    anchorRatio: Math.min(1, Math.max(0, ratioValue)),
  };
}

function parseFolderId(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 100) : null;
}

function parseStudyDate(value: unknown) {
  const raw = typeof value === "string" ? value : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : new Date().toISOString().slice(0, 10);
}

function parseActiveSeconds(value: unknown) {
  const raw = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return Math.round(Math.min(120, Math.max(0, raw)));
}

function parseNonNegativeInteger(value: unknown, fallback = 0) {
  const raw = typeof value === "number" ? value : Number(value);
  return Number.isInteger(raw) && raw >= 0 ? raw : fallback;
}

function readingStatus(maxProgress: number) {
  if (maxProgress >= COMPLETED_PROGRESS) return "completed";
  if (maxProgress > 0) return "in_progress";
  return "unread";
}

function documentJson(row: DocumentRow) {
  return {
    id: row.id,
    name: row.name,
    content: row.content,
    folderId: row.folder_id,
    readingStatus: readingStatus(row.max_reading_progress),
    maxReadingProgress: row.max_reading_progress,
    readingPosition: {
      progress: row.reading_progress,
      anchorId: row.reading_anchor,
      anchorRatio: row.reading_anchor_ratio,
      updatedAt: row.progress_updated_at,
      revision: row.progress_revision,
    },
    revision: row.revision,
    completedAt: row.completed_at,
    lastOpenedAt: row.last_opened_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function requireUser() {
  const user = await getChatGPTUser();
  if (!user) return null;
  return { ...user, ownerKey: user.email.trim().toLowerCase() };
}

function errorResponse(error: unknown) {
  const message = error instanceof Error ? error.message : "保存処理に失敗しました";
  const unavailable = message.includes("D1 binding") || message.includes("no such table") || message.includes("no such column");
  return Response.json(
    { error: unavailable ? "クラウド保存の準備中です。少し待ってから再度お試しください" : message },
    { status: 500 },
  );
}

async function folderBelongsToUser(folderId: string | null, ownerKey: string) {
  if (!folderId) return true;
  const row = await getD1()
    .prepare("SELECT id FROM study_folders WHERE id = ? AND owner_email = ?")
    .bind(folderId, ownerKey)
    .first<{ id: string }>();
  return Boolean(row);
}

function activityId(ownerKey: string, studyDate: string, documentId: string, folderId: string | null) {
  return `${ownerKey}|${studyDate}|${documentId}|${folderId ?? "unfiled"}`;
}

function activityStatement(
  ownerKey: string,
  documentId: string,
  folderId: string | null,
  studyDate: string,
  activeSeconds: number,
  readCharacters: number,
  completedDocuments: number,
) {
  return getD1()
    .prepare(
      `INSERT INTO study_activity (
         id, owner_email, document_id, folder_id, study_date,
         active_seconds, read_characters, completed_documents, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(id) DO UPDATE SET
         active_seconds = active_seconds + excluded.active_seconds,
         read_characters = read_characters + excluded.read_characters,
         completed_documents = completed_documents + excluded.completed_documents,
         updated_at = CURRENT_TIMESTAMP`,
    )
    .bind(
      activityId(ownerKey, studyDate, documentId, folderId),
      ownerKey,
      documentId,
      folderId,
      studyDate,
      activeSeconds,
      readCharacters,
      completedDocuments,
    );
}

async function recordActivityBestEffort(
  ownerKey: string,
  documentId: string,
  folderId: string | null,
  studyDate: string,
  activeSeconds: number,
  readCharacters: number,
  completedDocuments: number,
) {
  try {
    await activityStatement(
      ownerKey,
      documentId,
      folderId,
      studyDate,
      activeSeconds,
      readCharacters,
      completedDocuments,
    ).run();
  } catch {
    // The document/progress write is authoritative; a metrics failure must not
    // make the client retry and duplicate an otherwise successful save.
  }
}

const documentColumns = `id, name, content, content_bytes, folder_id, reading_progress,
  max_reading_progress, reading_anchor, reading_anchor_ratio, progress_updated_at,
  completed_at, last_opened_at, revision, progress_revision, created_at, updated_at`;

export async function GET(request: Request) {
  const user = await requireUser();
  if (!user) return Response.json({ error: "サインインが必要です" }, { status: 401 });

  try {
    const db = getD1();
    const url = new URL(request.url);
    const id = url.searchParams.get("id");

    if (id) {
      await db
        .prepare("UPDATE markdown_documents SET last_opened_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_email = ?")
        .bind(id, user.ownerKey)
        .run();
      const row = await db
        .prepare(`SELECT ${documentColumns} FROM markdown_documents WHERE id = ? AND owner_email = ?`)
        .bind(id, user.ownerKey)
        .first<DocumentRow>();
      if (!row) return Response.json({ error: "文書が見つかりません" }, { status: 404 });
      return Response.json({ document: documentJson(row) });
    }

    const { where, bindings } = buildDocumentListFilter(
      user.ownerKey,
      url.searchParams.get("q"),
      url.searchParams.get("folder"),
    );
    const page = parseDocumentPage(url.searchParams.get("page"));
    const pageSize = parseDocumentPageSize(url.searchParams.get("pageSize"));
    const offset = (page - 1) * pageSize;
    const listStatement = db
      .prepare(
        `SELECT id, name, folder_id, reading_progress, max_reading_progress,
                reading_anchor, reading_anchor_ratio, progress_updated_at,
                completed_at, last_opened_at, revision, progress_revision,
                created_at, updated_at, content_bytes AS size
         FROM markdown_documents
         WHERE ${where}
         ORDER BY COALESCE(last_opened_at, updated_at) DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...bindings, pageSize, offset);
    const countStatement = db
      .prepare(`SELECT COUNT(*) AS count FROM markdown_documents WHERE ${where}`)
      .bind(...bindings);

    const [result, matchingCount, usage, countRows] = await Promise.all([
      listStatement.all<{
        id: string;
        name: string;
        folder_id: string | null;
        size: number;
        reading_progress: number;
        max_reading_progress: number;
        reading_anchor: string | null;
        reading_anchor_ratio: number;
        progress_updated_at: string | null;
        completed_at: string | null;
        last_opened_at: string | null;
        revision: number;
        progress_revision: number;
        created_at: string;
        updated_at: string;
      }>(),
      countStatement.first<{ count: number }>(),
      db
        .prepare(
          `SELECT COUNT(*) AS document_count,
                  COALESCE(SUM(content_bytes), 0) AS used_bytes
           FROM markdown_documents
           WHERE owner_email = ?`,
        )
        .bind(user.ownerKey)
        .first<{ document_count: number; used_bytes: number }>(),
      db
        .prepare(
          `SELECT folder_id, COUNT(*) AS count
           FROM markdown_documents
           WHERE owner_email = ?
           GROUP BY folder_id`,
        )
        .bind(user.ownerKey)
        .all<{ folder_id: string | null; count: number }>(),
    ]);
    const matchingTotal = Number(matchingCount?.count ?? 0);
    const totalPages = Math.max(1, Math.ceil(matchingTotal / pageSize));
    const byFolder = Object.fromEntries(
      countRows.results
        .filter((row) => row.folder_id)
        .map((row) => [row.folder_id as string, Number(row.count)]),
    );
    const unfiled = Number(countRows.results.find((row) => !row.folder_id)?.count ?? 0);

    return Response.json({
      documents: result.results.map((row) => ({
        id: row.id,
        name: row.name,
        folderId: row.folder_id,
        size: row.size,
        readingStatus: readingStatus(row.max_reading_progress),
        maxReadingProgress: row.max_reading_progress,
        readingPosition: {
          progress: row.reading_progress,
          anchorId: row.reading_anchor,
          anchorRatio: row.reading_anchor_ratio,
          updatedAt: row.progress_updated_at,
          revision: row.progress_revision,
        },
        revision: row.revision,
        completedAt: row.completed_at,
        lastOpenedAt: row.last_opened_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
      usage: {
        documentCount: Number(usage?.document_count ?? 0),
        documentLimit: MAX_DOCUMENTS,
        remainingDocuments: Math.max(0, MAX_DOCUMENTS - Number(usage?.document_count ?? 0)),
        usedBytes: Number(usage?.used_bytes ?? 0),
        byteLimit: MAX_TOTAL_BYTES,
        remainingBytes: Math.max(0, MAX_TOTAL_BYTES - Number(usage?.used_bytes ?? 0)),
        maxBytesPerDocument: MAX_DOCUMENT_BYTES,
      },
      pagination: {
        page,
        pageSize,
        total: matchingTotal,
        totalPages,
        hasPrevious: page > 1,
        hasNext: page < totalPages,
      },
      folderCounts: {
        total: Number(usage?.document_count ?? 0),
        unfiled,
        byFolder,
      },
      user: { displayName: user.displayName },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  const user = await requireUser();
  if (!user) return Response.json({ error: "サインインが必要です" }, { status: 401 });

  try {
    const payload = (await request.json()) as {
      name?: unknown;
      content?: unknown;
      folderId?: unknown;
      readingPosition?: unknown;
      studyDate?: unknown;
    };
    const name = normalizeName(payload.name);
    const content = parseContent(payload.content);
    const contentBytes = contentByteLength(content);
    const folderId = parseFolderId(payload.folderId);
    const readingPosition = parseReadingPosition(payload.readingPosition);
    const validationError = contentError(content);
    if (validationError) return Response.json({ error: validationError }, { status: 400 });
    if (!(await folderBelongsToUser(folderId, user.ownerKey))) {
      return Response.json({ error: "指定した科目フォルダが見つかりません" }, { status: 404 });
    }

    const db = getD1();
    const id = crypto.randomUUID();
    const isCompleted = readingPosition.progress >= COMPLETED_PROGRESS;
    const insert = db
      .prepare(
        `INSERT INTO markdown_documents (
           id, owner_email, name, content, content_bytes, folder_id, reading_progress,
           max_reading_progress, reading_anchor, reading_anchor_ratio,
           progress_updated_at, completed_at, last_opened_at, revision,
           progress_revision, created_at, updated_at
         )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP,
                ${isCompleted ? "CURRENT_TIMESTAMP" : "NULL"},
                CURRENT_TIMESTAMP, 1, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
         WHERE (SELECT COUNT(*) FROM markdown_documents WHERE owner_email = ?) < ?
           AND (SELECT COALESCE(SUM(content_bytes), 0) FROM markdown_documents WHERE owner_email = ?) + ? <= ?`,
      )
      .bind(
        id,
        user.ownerKey,
        name,
        content,
        contentBytes,
        folderId,
        readingPosition.progress,
        readingPosition.progress,
        readingPosition.anchorId,
        readingPosition.anchorRatio,
        user.ownerKey,
        MAX_DOCUMENTS,
        user.ownerKey,
        contentBytes,
        MAX_TOTAL_BYTES,
      );
    const insertResult = await insert.run();
    if (!insertResult.meta.changes) {
      const usage = await db
        .prepare(
          `SELECT COUNT(*) AS document_count,
                  COALESCE(SUM(content_bytes), 0) AS used_bytes
           FROM markdown_documents
           WHERE owner_email = ?`,
        )
        .bind(user.ownerKey)
        .first<{ document_count: number; used_bytes: number }>();
      if ((usage?.document_count ?? 0) >= MAX_DOCUMENTS) {
        return Response.json({ error: `保存できる文書は${MAX_DOCUMENTS}件までです` }, { status: 409 });
      }
      return Response.json({ error: "クラウド保存の合計容量200MBを超えるため保存できません" }, { status: 409 });
    }

    if (readingPosition.progress > 0) {
      await recordActivityBestEffort(
        user.ownerKey,
        id,
        folderId,
        parseStudyDate(payload.studyDate),
        0,
        Math.round(content.length * readingPosition.progress / 100),
        isCompleted ? 1 : 0,
      );
    }

    const row = await db
      .prepare(`SELECT ${documentColumns} FROM markdown_documents WHERE id = ? AND owner_email = ?`)
      .bind(id, user.ownerKey)
      .first<DocumentRow>();
    return Response.json({ document: documentJson(row!) }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request) {
  const user = await requireUser();
  if (!user) return Response.json({ error: "サインインが必要です" }, { status: 401 });

  try {
    const payload = (await request.json()) as {
      id?: unknown;
      name?: unknown;
      content?: unknown;
      folderId?: unknown;
      readingPosition?: unknown;
      studyDate?: unknown;
      baseRevision?: unknown;
    };
    const id = typeof payload.id === "string" ? payload.id : "";
    const name = normalizeName(payload.name);
    const content = parseContent(payload.content);
    const contentBytes = contentByteLength(content);
    const readingPosition = parseReadingPosition(payload.readingPosition);
    const baseRevision = parseNonNegativeInteger(payload.baseRevision, -1);
    const validationError = contentError(content);
    if (!id) return Response.json({ error: "文書IDが必要です" }, { status: 400 });
    if (validationError) return Response.json({ error: validationError }, { status: 400 });

    const db = getD1();
    const current = await db
      .prepare(
        `SELECT folder_id, max_reading_progress, completed_at, content_bytes, revision
         FROM markdown_documents
         WHERE id = ? AND owner_email = ?`,
      )
      .bind(id, user.ownerKey)
      .first<{
        folder_id: string | null;
        max_reading_progress: number;
        completed_at: string | null;
        content_bytes: number;
        revision: number;
      }>();
    if (!current) return Response.json({ error: "文書が見つかりません" }, { status: 404 });
    if (baseRevision !== current.revision) {
      return Response.json(
        { error: "別の端末でこの教材が更新されています。内容を失わないよう、再度開いてから保存してください", code: "DOCUMENT_CONFLICT" },
        { status: 409 },
      );
    }
    const folderId = payload.folderId === undefined ? current.folder_id : parseFolderId(payload.folderId);
    if (!(await folderBelongsToUser(folderId, user.ownerKey))) {
      return Response.json({ error: "指定した科目フォルダが見つかりません" }, { status: 404 });
    }
    const nextMax = Math.max(current.max_reading_progress, readingPosition.progress);
    const readCharacters = Math.max(0, Math.round(content.length * (nextMax - current.max_reading_progress) / 100));
    const completedNow = !current.completed_at && nextMax >= COMPLETED_PROGRESS;
    const update = db
      .prepare(
        `UPDATE markdown_documents
         SET name = ?, content = ?, content_bytes = ?, folder_id = ?, reading_progress = ?,
             max_reading_progress = ?, reading_anchor = ?, reading_anchor_ratio = ?,
             progress_updated_at = CURRENT_TIMESTAMP,
             progress_revision = progress_revision + 1,
             revision = revision + 1,
             completed_at = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE completed_at END,
             last_opened_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND owner_email = ? AND revision = ?
           AND (
             SELECT COALESCE(SUM(content_bytes), 0)
             FROM markdown_documents
             WHERE owner_email = ?
           ) - content_bytes + ? <= ?`,
      )
      .bind(
        name,
        content,
        contentBytes,
        folderId,
        readingPosition.progress,
        nextMax,
        readingPosition.anchorId,
        readingPosition.anchorRatio,
        completedNow ? 1 : 0,
        id,
        user.ownerKey,
        baseRevision,
        user.ownerKey,
        contentBytes,
        MAX_TOTAL_BYTES,
      );
    const updateResult = await update.run();
    if (!updateResult.meta.changes) {
      const latest = await db
        .prepare("SELECT revision FROM markdown_documents WHERE id = ? AND owner_email = ?")
        .bind(id, user.ownerKey)
        .first<{ revision: number }>();
      if (!latest) return Response.json({ error: "文書が見つかりません" }, { status: 404 });
      if (latest.revision !== baseRevision) {
        return Response.json(
          { error: "別の端末でこの教材が更新されています。内容を失わないよう、再度開いてから保存してください", code: "DOCUMENT_CONFLICT" },
          { status: 409 },
        );
      }
      return Response.json({ error: "クラウド保存の合計容量200MBを超えるため保存できません" }, { status: 409 });
    }

    if (readCharacters > 0 || completedNow) {
      await recordActivityBestEffort(
        user.ownerKey,
        id,
        folderId,
        parseStudyDate(payload.studyDate),
        0,
        readCharacters,
        completedNow ? 1 : 0,
      );
    }

    const row = await db
      .prepare(`SELECT ${documentColumns} FROM markdown_documents WHERE id = ? AND owner_email = ?`)
      .bind(id, user.ownerKey)
      .first<DocumentRow>();
    return Response.json({ document: documentJson(row!) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request) {
  const user = await requireUser();
  if (!user) return Response.json({ error: "サインインが必要です" }, { status: 401 });

  try {
    const payload = (await request.json()) as {
      id?: unknown;
      name?: unknown;
      folderId?: unknown;
      readingPosition?: unknown;
      activeSeconds?: unknown;
      studyDate?: unknown;
      baseProgressRevision?: unknown;
    };
    const id = typeof payload.id === "string" ? payload.id : "";
    if (!id) return Response.json({ error: "文書IDが必要です" }, { status: 400 });

    const db = getD1();
    if (payload.readingPosition !== undefined) {
      const readingPosition = parseReadingPosition(payload.readingPosition);
      const activeSeconds = parseActiveSeconds(payload.activeSeconds);
      const baseProgressRevision = parseNonNegativeInteger(payload.baseProgressRevision, -1);
      const current = await db
        .prepare(
          `SELECT folder_id, reading_progress, max_reading_progress, reading_anchor,
                  reading_anchor_ratio, progress_updated_at, progress_revision,
                  completed_at, length(content) AS content_length
           FROM markdown_documents WHERE id = ? AND owner_email = ?`,
        )
        .bind(id, user.ownerKey)
        .first<{
          folder_id: string | null;
          reading_progress: number;
          max_reading_progress: number;
          reading_anchor: string | null;
          reading_anchor_ratio: number;
          progress_updated_at: string | null;
          progress_revision: number;
          completed_at: string | null;
          content_length: number;
        }>();
      if (!current) return Response.json({ error: "文書が見つかりません" }, { status: 404 });

      const nextMax = Math.max(current.max_reading_progress, readingPosition.progress);
      const readCharacters = Math.max(
        0,
        Math.round(current.content_length * (nextMax - current.max_reading_progress) / 100),
      );
      const completedNow = !current.completed_at && nextMax >= COMPLETED_PROGRESS;
      const updateResult = await db
        .prepare(
          `UPDATE markdown_documents
           SET reading_progress = ?, max_reading_progress = MAX(max_reading_progress, ?),
               reading_anchor = ?, reading_anchor_ratio = ?,
               progress_updated_at = CURRENT_TIMESTAMP,
               progress_revision = progress_revision + 1,
               completed_at = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE completed_at END,
               last_opened_at = CURRENT_TIMESTAMP
           WHERE id = ? AND owner_email = ? AND progress_revision = ?`,
        )
        .bind(
          readingPosition.progress,
          readingPosition.progress,
          readingPosition.anchorId,
          readingPosition.anchorRatio,
          completedNow ? 1 : 0,
          id,
          user.ownerKey,
          baseProgressRevision,
        )
        .run();
      const positionAccepted = Boolean(updateResult.meta.changes);
      if (activeSeconds > 0 || (positionAccepted && (readCharacters > 0 || completedNow))) {
        await recordActivityBestEffort(
          user.ownerKey,
          id,
          current.folder_id,
          parseStudyDate(payload.studyDate),
          activeSeconds,
          positionAccepted ? readCharacters : 0,
          positionAccepted && completedNow ? 1 : 0,
        );
      }
      const latest = await db
        .prepare(
          `SELECT reading_progress, max_reading_progress, reading_anchor,
                  reading_anchor_ratio, progress_updated_at, progress_revision,
                  completed_at
           FROM markdown_documents
           WHERE id = ? AND owner_email = ?`,
        )
        .bind(id, user.ownerKey)
        .first<{
          reading_progress: number;
          max_reading_progress: number;
          reading_anchor: string | null;
          reading_anchor_ratio: number;
          progress_updated_at: string | null;
          progress_revision: number;
          completed_at: string | null;
        }>();
      if (!latest) return Response.json({ error: "文書が見つかりません" }, { status: 404 });
      return Response.json({
        id,
        positionAccepted,
        readingStatus: readingStatus(latest.max_reading_progress),
        maxReadingProgress: latest.max_reading_progress,
        completedAt: latest.completed_at,
        readingPosition: {
          progress: latest.reading_progress,
          anchorId: latest.reading_anchor,
          anchorRatio: latest.reading_anchor_ratio,
          updatedAt: latest.progress_updated_at,
          revision: latest.progress_revision,
        },
      });
    }

    if (payload.folderId !== undefined) {
      const folderId = parseFolderId(payload.folderId);
      if (!(await folderBelongsToUser(folderId, user.ownerKey))) {
        return Response.json({ error: "指定した科目フォルダが見つかりません" }, { status: 404 });
      }
      const result = await db
        .prepare(
          `UPDATE markdown_documents
           SET folder_id = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND owner_email = ?`,
        )
        .bind(folderId, id, user.ownerKey)
        .run();
      if (!result.meta.changes) return Response.json({ error: "文書が見つかりません" }, { status: 404 });
      const updated = await db
        .prepare("SELECT revision FROM markdown_documents WHERE id = ? AND owner_email = ?")
        .bind(id, user.ownerKey)
        .first<{ revision: number }>();
      return Response.json({ id, folderId, revision: updated?.revision ?? 1 });
    }

    const name = normalizeName(payload.name);
    const result = await db
      .prepare(
        `UPDATE markdown_documents
         SET name = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND owner_email = ?`,
      )
      .bind(name, id, user.ownerKey)
      .run();
    if (!result.meta.changes) return Response.json({ error: "文書が見つかりません" }, { status: 404 });
    const updated = await db
      .prepare("SELECT revision FROM markdown_documents WHERE id = ? AND owner_email = ?")
      .bind(id, user.ownerKey)
      .first<{ revision: number }>();
    return Response.json({ id, name, revision: updated?.revision ?? 1 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  const user = await requireUser();
  if (!user) return Response.json({ error: "サインインが必要です" }, { status: 401 });

  try {
    const id = new URL(request.url).searchParams.get("id") ?? "";
    if (!id) return Response.json({ error: "文書IDが必要です" }, { status: 400 });
    const result = await getD1()
      .prepare("DELETE FROM markdown_documents WHERE id = ? AND owner_email = ?")
      .bind(id, user.ownerKey)
      .run();
    if (!result.meta.changes) return Response.json({ error: "文書が見つかりません" }, { status: 404 });
    return Response.json({ deleted: true });
  } catch (error) {
    return errorResponse(error);
  }
}
