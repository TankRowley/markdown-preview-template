import { getChatGPTUser } from "../../chatgpt-auth";
import { getD1 } from "../../../db";

export const dynamic = "force-dynamic";

const COMPLETED_PROGRESS = 98;

async function requireUser() {
  const user = await getChatGPTUser();
  if (!user) return null;
  return { ...user, ownerKey: user.email.trim().toLowerCase() };
}

function validDate(value: string | null, fallback: string) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : fallback;
}

function errorResponse(error: unknown) {
  const message = error instanceof Error ? error.message : "学習状況を取得できませんでした";
  const unavailable = message.includes("D1 binding") || message.includes("no such table") || message.includes("no such column");
  return Response.json(
    { error: unavailable ? "学習ダッシュボードの準備中です。少し待ってから再度お試しください" : message },
    { status: 500 },
  );
}

export async function GET(request: Request) {
  const user = await requireUser();
  if (!user) return Response.json({ error: "サインインが必要です" }, { status: 401 });

  try {
    const url = new URL(request.url);
    const today = new Date().toISOString().slice(0, 10);
    const fromFallback = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);
    const from = validDate(url.searchParams.get("from"), fromFallback);
    const to = validDate(url.searchParams.get("to"), today);
    const db = getD1();

    const [folderRows, documentRows, activityRows, lastOpened] = await Promise.all([
      db
        .prepare("SELECT id, name, color FROM study_folders WHERE owner_email = ? ORDER BY lower(name)")
        .bind(user.ownerKey)
        .all<{ id: string; name: string; color: string }>(),
      db
        .prepare(
          `SELECT folder_id, COUNT(*) AS document_count,
                  SUM(CASE WHEN max_reading_progress >= ? THEN 1 ELSE 0 END) AS completed_count,
                  SUM(CASE WHEN max_reading_progress > 0 AND max_reading_progress < ? THEN 1 ELSE 0 END) AS in_progress_count
           FROM markdown_documents
           WHERE owner_email = ?
           GROUP BY folder_id`,
        )
        .bind(COMPLETED_PROGRESS, COMPLETED_PROGRESS, user.ownerKey)
        .all<{
          folder_id: string | null;
          document_count: number;
          completed_count: number;
          in_progress_count: number;
        }>(),
      db
        .prepare(
          `SELECT folder_id, SUM(active_seconds) AS active_seconds,
                  SUM(read_characters) AS read_characters,
                  SUM(completed_documents) AS completed_documents,
                  COUNT(DISTINCT CASE WHEN active_seconds > 0 THEN study_date END) AS study_days
           FROM study_activity
           WHERE owner_email = ? AND study_date BETWEEN ? AND ?
           GROUP BY folder_id`,
        )
        .bind(user.ownerKey, from, to)
        .all<{
          folder_id: string | null;
          active_seconds: number;
          read_characters: number;
          completed_documents: number;
          study_days: number;
        }>(),
      db
        .prepare(
          `SELECT d.id, d.name, d.folder_id, d.reading_progress, d.max_reading_progress,
                  d.last_opened_at, f.name AS folder_name, f.color AS folder_color
           FROM markdown_documents d
           LEFT JOIN study_folders f ON f.id = d.folder_id AND f.owner_email = d.owner_email
           WHERE d.owner_email = ? AND d.last_opened_at IS NOT NULL
           ORDER BY d.last_opened_at DESC
           LIMIT 1`,
        )
        .bind(user.ownerKey)
        .first<{
          id: string;
          name: string;
          folder_id: string | null;
          reading_progress: number;
          max_reading_progress: number;
          last_opened_at: string;
          folder_name: string | null;
          folder_color: string | null;
        }>(),
    ]);

    const documentsByFolder = new Map(documentRows.results.map((row) => [row.folder_id ?? "", row]));
    const activityByFolder = new Map(activityRows.results.map((row) => [row.folder_id ?? "", row]));
    const totalSeconds = activityRows.results.reduce((sum, row) => sum + Number(row.active_seconds || 0), 0);
    const totalReadCharacters = activityRows.results.reduce((sum, row) => sum + Number(row.read_characters || 0), 0);
    const totalCompletedDocuments = activityRows.results.reduce((sum, row) => sum + Number(row.completed_documents || 0), 0);
    const allDays = await db
      .prepare(
        `SELECT COUNT(DISTINCT study_date) AS study_days
         FROM study_activity
         WHERE owner_email = ? AND study_date BETWEEN ? AND ? AND active_seconds > 0`,
      )
      .bind(user.ownerKey, from, to)
      .first<{ study_days: number }>();

    const folderDefinitions = folderRows.results.map((folder) => ({
      id: folder.id,
      name: folder.name,
      color: folder.color,
    }));
    const hasUnfiled = documentsByFolder.has("") || activityByFolder.has("");
    if (hasUnfiled) folderDefinitions.push({ id: "", name: "未分類", color: "slate" });

    const subjects = folderDefinitions.map((folder) => {
      const docs = documentsByFolder.get(folder.id);
      const activity = activityByFolder.get(folder.id);
      const seconds = Number(activity?.active_seconds || 0);
      return {
        folderId: folder.id || null,
        name: folder.name,
        color: folder.color,
        seconds,
        percentage: totalSeconds > 0 ? Math.round(seconds / totalSeconds * 100) : 0,
        readCharacters: Number(activity?.read_characters || 0),
        completedDocuments: Number(activity?.completed_documents || 0),
        studyDays: Number(activity?.study_days || 0),
        documentCount: Number(docs?.document_count || 0),
        completedCount: Number(docs?.completed_count || 0),
        inProgressCount: Number(docs?.in_progress_count || 0),
      };
    }).sort((left, right) => right.seconds - left.seconds || left.name.localeCompare(right.name, "ja"));

    return Response.json({
      range: { from, to, days: 7 },
      totals: {
        seconds: totalSeconds,
        readCharacters: totalReadCharacters,
        completedDocuments: totalCompletedDocuments,
        studyDays: Number(allDays?.study_days || 0),
      },
      subjects,
      lastOpened: lastOpened ? {
        id: lastOpened.id,
        name: lastOpened.name,
        folderId: lastOpened.folder_id,
        folderName: lastOpened.folder_name ?? "未分類",
        folderColor: lastOpened.folder_color ?? "slate",
        progress: lastOpened.reading_progress,
        maxProgress: lastOpened.max_reading_progress,
        readingStatus: lastOpened.max_reading_progress >= COMPLETED_PROGRESS
          ? "completed"
          : lastOpened.max_reading_progress > 0 ? "in_progress" : "unread",
        lastOpenedAt: lastOpened.last_opened_at,
      } : null,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
