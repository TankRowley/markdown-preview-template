import { getChatGPTUser } from "../../chatgpt-auth";
import { getD1 } from "../../../db";

export const dynamic = "force-dynamic";

const MAX_FOLDERS = 50;
const COLORS = ["indigo", "cyan", "emerald", "amber", "rose", "violet"];

async function requireUser() {
  const user = await getChatGPTUser();
  if (!user) return null;
  return { ...user, ownerKey: user.email.trim().toLowerCase() };
}

function normalizeName(value: unknown) {
  return (typeof value === "string" ? value : "")
    .trim()
    .replace(/[\u0000-\u001f]/g, "")
    .slice(0, 40);
}

function normalizeColor(value: unknown) {
  return typeof value === "string" && COLORS.includes(value) ? value : COLORS[0];
}

function errorResponse(error: unknown) {
  const message = error instanceof Error ? error.message : "フォルダ処理に失敗しました";
  const unavailable = message.includes("D1 binding") || message.includes("no such table") || message.includes("no such column");
  return Response.json(
    { error: unavailable ? "クラウド保存の準備中です。少し待ってから再度お試しください" : message },
    { status: 500 },
  );
}

async function nameExists(ownerKey: string, name: string, excludeId = "") {
  const row = await getD1()
    .prepare(
      `SELECT id FROM study_folders
       WHERE owner_email = ? AND lower(name) = lower(?) AND id != ?
       LIMIT 1`,
    )
    .bind(ownerKey, name, excludeId)
    .first<{ id: string }>();
  return Boolean(row);
}

export async function GET() {
  const user = await requireUser();
  if (!user) return Response.json({ error: "サインインが必要です" }, { status: 401 });
  try {
    const result = await getD1()
      .prepare(
        `SELECT id, name, color, created_at, updated_at
         FROM study_folders
         WHERE owner_email = ?
         ORDER BY lower(name) ASC`,
      )
      .bind(user.ownerKey)
      .all<{
        id: string;
        name: string;
        color: string;
        created_at: string;
        updated_at: string;
      }>();
    return Response.json({
      folders: result.results.map((row) => ({
        id: row.id,
        name: row.name,
        color: row.color,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  const user = await requireUser();
  if (!user) return Response.json({ error: "サインインが必要です" }, { status: 401 });
  try {
    const payload = (await request.json()) as { name?: unknown; color?: unknown };
    const name = normalizeName(payload.name);
    if (!name) return Response.json({ error: "科目名を入力してください" }, { status: 400 });
    if (await nameExists(user.ownerKey, name)) {
      return Response.json({ error: "同じ名前の科目フォルダがあります" }, { status: 409 });
    }
    const db = getD1();
    const count = await db
      .prepare("SELECT COUNT(*) AS count FROM study_folders WHERE owner_email = ?")
      .bind(user.ownerKey)
      .first<{ count: number }>();
    if ((count?.count ?? 0) >= MAX_FOLDERS) {
      return Response.json({ error: `科目フォルダは${MAX_FOLDERS}件までです` }, { status: 409 });
    }
    const id = crypto.randomUUID();
    const color = normalizeColor(payload.color);
    await db
      .prepare(
        `INSERT INTO study_folders (id, owner_email, name, color, created_at, updated_at)
         VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      )
      .bind(id, user.ownerKey, name, color)
      .run();
    return Response.json({ folder: { id, name, color } }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request) {
  const user = await requireUser();
  if (!user) return Response.json({ error: "サインインが必要です" }, { status: 401 });
  try {
    const payload = (await request.json()) as { id?: unknown; name?: unknown; color?: unknown };
    const id = typeof payload.id === "string" ? payload.id : "";
    const name = normalizeName(payload.name);
    if (!id || !name) return Response.json({ error: "科目名を入力してください" }, { status: 400 });
    if (await nameExists(user.ownerKey, name, id)) {
      return Response.json({ error: "同じ名前の科目フォルダがあります" }, { status: 409 });
    }
    const color = normalizeColor(payload.color);
    const result = await getD1()
      .prepare(
        `UPDATE study_folders SET name = ?, color = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND owner_email = ?`,
      )
      .bind(name, color, id, user.ownerKey)
      .run();
    if (!result.meta.changes) return Response.json({ error: "科目フォルダが見つかりません" }, { status: 404 });
    return Response.json({ folder: { id, name, color } });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  const user = await requireUser();
  if (!user) return Response.json({ error: "サインインが必要です" }, { status: 401 });
  try {
    const id = new URL(request.url).searchParams.get("id") ?? "";
    if (!id) return Response.json({ error: "科目フォルダIDが必要です" }, { status: 400 });
    const db = getD1();
    const owned = await db
      .prepare("SELECT id FROM study_folders WHERE id = ? AND owner_email = ?")
      .bind(id, user.ownerKey)
      .first<{ id: string }>();
    if (!owned) return Response.json({ error: "科目フォルダが見つかりません" }, { status: 404 });
    await db.batch([
      db
        .prepare(
          `UPDATE markdown_documents
           SET folder_id = NULL, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
           WHERE folder_id = ? AND owner_email = ?`,
        )
        .bind(id, user.ownerKey),
      db
        .prepare("UPDATE study_activity SET folder_id = NULL WHERE folder_id = ? AND owner_email = ?")
        .bind(id, user.ownerKey),
      db
        .prepare("DELETE FROM study_folders WHERE id = ? AND owner_email = ?")
        .bind(id, user.ownerKey),
    ]);
    return Response.json({ deleted: true });
  } catch (error) {
    return errorResponse(error);
  }
}
