"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { progressRetryDelay, shouldConfirmDocumentSwitch } from "./lib/cloud-rules.mjs";
import {
  BarChart3,
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleEllipsis,
  ClipboardPaste,
  CloudUpload,
  Copy,
  FileText,
  FilePlus2,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  LayoutDashboard,
  Library,
  Loader2,
  Menu,
  Minus,
  PanelLeftClose,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";

const SAMPLE = `# Markdownを、読むための場所

このサイトは、Markdownファイルを読みやすく表示します。通常は**端末の中だけで処理**し、「クラウド保存」を押した文書だけを同期します。

## 使い方

1. 左側のエリアへ \`.md\` ファイルをドロップします
2. 文字サイズ・行間・本文幅を好みに合わせます
3. 調べたい言葉を選択して、辞書を開きます
4. 別端末でも読みたい文書だけ、クラウドへ保存します

> 長い教材や技術メモでも、読むことに集中できる余白と行間を用意しています。

## コードも読みやすく

\`\`\`java
List<String> notes = new ArrayList<>();
notes.add("読みやすさを優先する");
System.out.println(notes.get(0));
\`\`\`

### Mermaid の図も表示できます

\`\`\`mermaid
flowchart LR
  A[Markdown] --> B[Mermaid]
  B --> C[図として表示]
\`\`\`

### 対応しているもの

- 見出し、箇条書き、引用
- 表、リンク、画像
- インラインコードとコードブロック
- スマートフォン、タブレット、PC
`;

type OutlineItem = { id: string; text: string; level: number };
type WidthMode = "narrow" | "standard" | "wide";
type ReadingPosition = {
  progress: number;
  anchorId: string | null;
  anchorRatio: number;
  updatedAt: string | null;
  revision: number;
};
type ReadingStatus = "unread" | "in_progress" | "completed";
type StudyFolder = {
  id: string;
  name: string;
  color: string;
  createdAt?: string;
  updatedAt?: string;
};
type CloudDocumentSummary = {
  id: string;
  name: string;
  revision: number;
  size: number;
  folderId: string | null;
  readingStatus: ReadingStatus;
  maxReadingProgress: number;
  readingPosition: ReadingPosition;
  completedAt: string | null;
  lastOpenedAt: string | null;
  createdAt: string;
  updatedAt: string;
};
type CloudDocument = CloudDocumentSummary & { content: string };
type CloudUsage = {
  documentCount: number;
  documentLimit: number;
  remainingDocuments: number;
  usedBytes: number;
  byteLimit: number;
  remainingBytes: number;
  maxBytesPerDocument: number;
};
type DashboardSubject = {
  folderId: string | null;
  name: string;
  color: string;
  seconds: number;
  percentage: number;
  readCharacters: number;
  completedDocuments: number;
  studyDays: number;
  documentCount: number;
  completedCount: number;
  inProgressCount: number;
};
type DashboardData = {
  range: { from: string; to: string; days: number };
  totals: {
    seconds: number;
    readCharacters: number;
    completedDocuments: number;
    studyDays: number;
  };
  subjects: DashboardSubject[];
  lastOpened: null | {
    id: string;
    name: string;
    folderId: string | null;
    folderName: string;
    folderColor: string;
    progress: number;
    maxProgress: number;
    readingStatus: ReadingStatus;
    lastOpenedAt: string;
  };
};
type DocumentNotice = { name: string; detail: string };
type ProgressSyncState = "local" | "pending" | "saving" | "saved" | "error";
type ManagerView = "dashboard" | "library";
type FolderFilter = "all" | "unfiled" | string;
type DocumentPagination = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasPrevious: boolean;
  hasNext: boolean;
};
type FolderCounts = {
  total: number;
  unfiled: number;
  byFolder: Record<string, number>;
};
type PendingDocumentAction =
  | { kind: "cloud"; id: string }
  | { kind: "blank" }
  | { kind: "file"; file: File }
  | { kind: "paste"; markdown: string };
type PendingProgress = { id: string; position: ReadingPosition; activeSeconds: number };

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const payload = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) throw new Error(payload.error || "クラウド処理に失敗しました");
  return payload;
}

function formatCloudDate(value: string) {
  const normalized = /Z$|[+-]\d\d:\d\d$/.test(value) ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function formatBytes(value: number) {
  if (value < 1000) return `${value}B`;
  if (value < 1_000_000) return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}KB`;
  return `${(value / 1_000_000).toFixed(value < 10_000_000 ? 1 : 0)}MB`;
}

function formatDuration(seconds: number) {
  if (seconds < 60) return seconds > 0 ? "1分未満" : "0分";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}分`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}時間${rest}分` : `${hours}時間`;
}

function formatInformationAmount(characters: number) {
  if (characters < 1000) return `${characters.toLocaleString()}字`;
  return `${(characters / 1000).toFixed(characters < 10000 ? 1 : 0)}千字`;
}

function localDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dashboardRange() {
  const to = new Date();
  const from = new Date(to);
  from.setDate(to.getDate() - 6);
  return { from: localDateString(from), to: localDateString(to) };
}

function readingStatusLabel(status: ReadingStatus) {
  if (status === "completed") return "読了";
  if (status === "in_progress") return "読書中";
  return "未読";
}

function slugify(text: string, index: number) {
  const base = text
    .toLowerCase()
    .trim()
    .replace(/<[^>]*>/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
  return base || `section-${index + 1}`;
}

function readerStickyOffset() {
  return window.innerWidth <= 700 ? 122 : 146;
}

function measureReadingPosition(paper: HTMLElement): ReadingPosition {
  const rect = paper.getBoundingClientRect();
  const pageTop = window.scrollY + rect.top;
  const pageBottom = window.scrollY + rect.bottom;
  const stickyOffset = readerStickyOffset();
  const start = pageTop - stickyOffset;
  const end = Math.max(start + 1, pageBottom - window.innerHeight);
  const overall = Math.min(1, Math.max(0, (window.scrollY - start) / (end - start)));
  const readingLine = window.scrollY + stickyOffset + 12;
  const headings = Array.from(paper.querySelectorAll<HTMLElement>("h1[id], h2[id], h3[id]"));

  if (!headings.length) {
    return { progress: Math.round(overall * 100), anchorId: null, anchorRatio: 0, updatedAt: null, revision: 0 };
  }

  let anchorIndex = 0;
  headings.forEach((heading, index) => {
    const headingTop = window.scrollY + heading.getBoundingClientRect().top;
    if (headingTop <= readingLine) anchorIndex = index;
  });
  const anchor = headings[anchorIndex];
  const sectionStart = window.scrollY + anchor.getBoundingClientRect().top;
  const nextHeading = headings[anchorIndex + 1];
  const sectionEnd = nextHeading
    ? window.scrollY + nextHeading.getBoundingClientRect().top
    : pageBottom;
  const anchorRatio = Math.min(1, Math.max(0, (readingLine - sectionStart) / Math.max(1, sectionEnd - sectionStart)));

  return {
    progress: Math.round(overall * 100),
    anchorId: anchor.id || null,
    anchorRatio,
    updatedAt: null,
    revision: 0,
  };
}

function targetScrollPosition(paper: HTMLElement, position: ReadingPosition) {
  const stickyOffset = readerStickyOffset();
  const anchor = position.anchorId ? document.getElementById(position.anchorId) : null;
  if (anchor && paper.contains(anchor)) {
    const headings = Array.from(paper.querySelectorAll<HTMLElement>("h1[id], h2[id], h3[id]"));
    const anchorIndex = headings.indexOf(anchor as HTMLElement);
    const sectionStart = window.scrollY + anchor.getBoundingClientRect().top;
    const nextHeading = anchorIndex >= 0 ? headings[anchorIndex + 1] : null;
    const paperBottom = window.scrollY + paper.getBoundingClientRect().bottom;
    const sectionEnd = nextHeading
      ? window.scrollY + nextHeading.getBoundingClientRect().top
      : paperBottom;
    return Math.max(0, sectionStart + position.anchorRatio * Math.max(1, sectionEnd - sectionStart) - stickyOffset - 12);
  }

  const rect = paper.getBoundingClientRect();
  const pageTop = window.scrollY + rect.top;
  const pageBottom = window.scrollY + rect.bottom;
  const start = pageTop - stickyOffset;
  const end = Math.max(start + 1, pageBottom - window.innerHeight);
  return Math.max(0, start + (Math.min(100, Math.max(0, position.progress)) / 100) * (end - start));
}

function positionsAreClose(left: ReadingPosition, right: ReadingPosition) {
  return left.anchorId === right.anchorId
    && Math.abs(left.progress - right.progress) < 2
    && Math.abs(left.anchorRatio - right.anchorRatio) < 0.06;
}

function useDialogFocus(
  open: boolean,
  dialogRef: React.RefObject<HTMLElement | null>,
  initialFocusRef: React.RefObject<HTMLElement | null>,
  onClose: () => void,
) {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = window.setTimeout(() => {
      initialFocusRef.current?.focus();
    }, 0);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      )).filter((element) => !element.hasAttribute("hidden"));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus();
    };
  }, [dialogRef, initialFocusRef, open]);
}

export default function Home() {
  const fileInput = useRef<HTMLInputElement>(null);
  const paperRef = useRef<HTMLElement>(null);
  const activeCloudIdRef = useRef<string | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const pendingProgressRef = useRef<PendingProgress | null>(null);
  const lastSyncedProgressRef = useRef<{ id: string; position: ReadingPosition } | null>(null);
  const progressSyncInFlightRef = useRef(false);
  const progressRetryCountRef = useRef(0);
  const flushReadingPositionRef = useRef<(keepalive?: boolean) => void>(() => {});
  const pendingRestoreRef = useRef<{ id: string; position: ReadingPosition } | null>(null);
  const restoringPositionRef = useRef(false);
  const lastInteractionRef = useRef(0);
  const pasteDialogRef = useRef<HTMLElement>(null);
  const pasteInitialFocusRef = useRef<HTMLTextAreaElement>(null);
  const managerDialogRef = useRef<HTMLElement>(null);
  const managerInitialFocusRef = useRef<HTMLButtonElement>(null);
  const switchDialogRef = useRef<HTMLElement>(null);
  const switchInitialFocusRef = useRef<HTMLButtonElement>(null);
  const [markdown, setMarkdown] = useState(SAMPLE);
  const [renderedMarkdownHtml, setRenderedMarkdownHtml] = useState("");
  const [renderedHtml, setRenderedHtml] = useState("");
  const [fileName, setFileName] = useState("はじめに.md");
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [fontSize, setFontSize] = useState(18);
  const [lineHeight, setLineHeight] = useState(1.9);
  const [widthMode, setWidthMode] = useState<WidthMode>("standard");
  const [dictionaryWord, setDictionaryWord] = useState("");
  const [dragging, setDragging] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [draftMarkdown, setDraftMarkdown] = useState("");
  const [managerOpen, setManagerOpen] = useState(false);
  const [managerView, setManagerView] = useState<ManagerView>("dashboard");
  const [cloudDocuments, setCloudDocuments] = useState<CloudDocumentSummary[]>([]);
  const [cloudPagination, setCloudPagination] = useState<DocumentPagination>({
    page: 1,
    pageSize: 50,
    total: 0,
    totalPages: 1,
    hasPrevious: false,
    hasNext: false,
  });
  const [folderCounts, setFolderCounts] = useState<FolderCounts>({ total: 0, unfiled: 0, byFolder: {} });
  const [cloudUsage, setCloudUsage] = useState<CloudUsage>({
    documentCount: 0,
    documentLimit: 2_000,
    remainingDocuments: 2_000,
    usedBytes: 0,
    byteLimit: 200_000_000,
    remainingBytes: 200_000_000,
    maxBytesPerDocument: 1_000_000,
  });
  const [studyFolders, setStudyFolders] = useState<StudyFolder[]>([]);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [folderFilter, setFolderFilter] = useState<FolderFilter>("all");
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [editFolderId, setEditFolderId] = useState<string | null>(null);
  const [editFolderName, setEditFolderName] = useState("");
  const [deleteFolderId, setDeleteFolderId] = useState<string | null>(null);
  const [moveDocumentId, setMoveDocumentId] = useState<string | null>(null);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudSaving, setCloudSaving] = useState(false);
  const [cloudError, setCloudError] = useState("");
  const [cloudUser, setCloudUser] = useState("");
  const [cloudSearch, setCloudSearch] = useState("");
  const [activeCloudId, setActiveCloudId] = useState<string | null>(null);
  const [activeCloudFolderId, setActiveCloudFolderId] = useState<string | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<{ name: string; content: string; revision: number } | null>(null);
  const [localUnsaved, setLocalUnsaved] = useState(false);
  const [pendingDocumentAction, setPendingDocumentAction] = useState<PendingDocumentAction | null>(null);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState("サンプルを表示しています");
  const [remainingPercent, setRemainingPercent] = useState(100);
  const [documentNotice, setDocumentNotice] = useState<DocumentNotice | null>(null);
  const [progressSyncState, setProgressSyncState] = useState<ProgressSyncState>("local");
  const [restoreSequence, setRestoreSequence] = useState(0);

  useDialogFocus(pasteOpen, pasteDialogRef, pasteInitialFocusRef, () => setPasteOpen(false));
  useDialogFocus(managerOpen && !pendingDocumentAction, managerDialogRef, managerInitialFocusRef, () => setManagerOpen(false));
  useDialogFocus(Boolean(pendingDocumentAction), switchDialogRef, switchInitialFocusRef, () => {
    if (pendingDocumentAction?.kind === "paste") setPasteOpen(true);
    setPendingDocumentAction(null);
  });

  useEffect(() => {
    if (!pasteOpen && !managerOpen && !pendingDocumentAction) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [managerOpen, pasteOpen, pendingDocumentAction]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      marked.setOptions({ gfm: true, breaks: false });
      const raw = marked.parse(markdown, { async: false }) as string;
      const parser = new DOMParser();
      const doc = parser.parseFromString(raw, "text/html");
      const used = new Set<string>();
      const nextOutline: OutlineItem[] = [];

      doc.querySelectorAll("h1, h2, h3").forEach((heading, index) => {
        const text = heading.textContent?.trim() || `セクション ${index + 1}`;
        let id = slugify(text, index);
        let suffix = 2;
        while (used.has(id)) id = `${slugify(text, index)}-${suffix++}`;
        used.add(id);
        heading.id = id;
        nextOutline.push({ id, text, level: Number(heading.tagName.slice(1)) });
      });

      doc.querySelectorAll("a").forEach((link) => {
        link.setAttribute("target", "_blank");
        link.setAttribute("rel", "noopener noreferrer");
      });

      doc.querySelectorAll("pre > code").forEach((code) => {
        const language = Array.from(code.classList)
          .find((className) => className.startsWith("language-"))
          ?.slice("language-".length)
          .toLowerCase();
        if (language !== "mermaid" || !code.parentElement) return;

        const diagram = doc.createElement("div");
        diagram.className = "mermaid-diagram is-loading";
        diagram.setAttribute("data-mermaid-source", encodeURIComponent(code.textContent || ""));
        diagram.setAttribute("aria-label", "Mermaid 図を描画中");
        diagram.setAttribute("aria-busy", "true");
        code.parentElement.replaceWith(diagram);
      });

      const sanitizedHtml = DOMPurify.sanitize(doc.body.innerHTML);
      setRenderedMarkdownHtml(sanitizedHtml);
      setRenderedHtml(sanitizedHtml);
      setOutline(nextOutline);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [markdown]);

  useEffect(() => {
    let cancelled = false;

    const renderDiagrams = async () => {
      const parser = new DOMParser();
      const doc = parser.parseFromString(renderedMarkdownHtml, "text/html");
      const diagrams = Array.from(doc.querySelectorAll<HTMLElement>(".mermaid-diagram[data-mermaid-source]"));
      if (!diagrams.length) {
        setRenderedHtml(renderedMarkdownHtml);
        return;
      }

      const { default: mermaid } = await import("mermaid");
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: "neutral",
        fontFamily: "Inter, Noto Sans JP, system-ui, sans-serif",
      });

      const prefix = `markdown-preview-mermaid-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      for (const [index, diagram] of diagrams.entries()) {
        try {
          const source = decodeURIComponent(diagram.dataset.mermaidSource || "");
          const result = await mermaid.render(`${prefix}-${index}`, source);
          diagram.innerHTML = DOMPurify.sanitize(result.svg, {
            USE_PROFILES: { html: true, svg: true, svgFilters: true },
          });
          diagram.classList.remove("is-loading");
          diagram.classList.add("is-ready");
          diagram.removeAttribute("aria-busy");
          diagram.setAttribute("aria-label", "Mermaid 図");
        } catch {
          diagram.replaceChildren();
          const error = doc.createElement("div");
          error.className = "mermaid-error";
          error.setAttribute("role", "alert");
          error.textContent = "Mermaid 図を表示できません。記法を確認してください。";
          diagram.appendChild(error);
          diagram.classList.remove("is-loading");
          diagram.classList.add("has-error");
          diagram.removeAttribute("aria-busy");
          diagram.setAttribute("aria-label", "Mermaid 図の記法エラー");
        }
      }

      if (!cancelled) {
        setRenderedHtml(DOMPurify.sanitize(doc.body.innerHTML, {
          USE_PROFILES: { html: true, svg: true, svgFilters: true },
        }));
      }
    };

    if (renderedMarkdownHtml) void renderDiagrams();
    return () => {
      cancelled = true;
    };
  }, [renderedMarkdownHtml]);

  useEffect(() => {
    activeCloudIdRef.current = activeCloudId;
  }, [activeCloudId]);

  const flushReadingPosition = useCallback(async (keepalive = false) => {
    if (progressTimerRef.current !== null) {
      window.clearTimeout(progressTimerRef.current);
      progressTimerRef.current = null;
    }
    if (progressSyncInFlightRef.current) return;
    const pending = pendingProgressRef.current;
    pendingProgressRef.current = null;
    if (!pending) return;

    progressSyncInFlightRef.current = true;
    if (activeCloudIdRef.current === pending.id) setProgressSyncState("saving");
    try {
      const payload = await apiRequest<{
        positionAccepted: boolean;
        readingPosition: ReadingPosition;
        readingStatus: ReadingStatus;
        maxReadingProgress: number;
        completedAt: string | null;
      }>("/api/documents", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: pending.id,
          readingPosition: pending.position,
          baseProgressRevision: lastSyncedProgressRef.current?.id === pending.id
            ? lastSyncedProgressRef.current.position.revision
            : pending.position.revision,
          activeSeconds: pending.activeSeconds,
          studyDate: localDateString(),
        }),
        keepalive,
      });
      const synced = {
        ...payload.readingPosition,
        updatedAt: payload.readingPosition.updatedAt ?? new Date().toISOString(),
      };
      lastSyncedProgressRef.current = { id: pending.id, position: synced };
      progressRetryCountRef.current = 0;
      setCloudDocuments((items) => items.map((item) => (
        item.id === pending.id ? {
          ...item,
          readingPosition: synced,
          readingStatus: payload.readingStatus,
          maxReadingProgress: payload.maxReadingProgress,
          completedAt: payload.completedAt,
          lastOpenedAt: new Date().toISOString(),
        } : item
      )));
      if (activeCloudIdRef.current === pending.id) setProgressSyncState("saved");
    } catch {
      const currentPending = pendingProgressRef.current as PendingProgress | null;
      pendingProgressRef.current = currentPending
        ? currentPending.id === pending.id
          ? {
              ...currentPending,
              activeSeconds: currentPending.activeSeconds + pending.activeSeconds,
            }
          : currentPending
        : pending;
      progressRetryCountRef.current += 1;
      if (activeCloudIdRef.current === pending.id) setProgressSyncState("error");
    } finally {
      progressSyncInFlightRef.current = false;
      if (pendingProgressRef.current) {
        const retryDelay = progressRetryDelay(progressRetryCountRef.current);
        progressTimerRef.current = window.setTimeout(() => {
          flushReadingPositionRef.current();
        }, retryDelay);
      }
    }
  }, []);

  useEffect(() => {
    flushReadingPositionRef.current = (keepalive = false) => {
      void flushReadingPosition(keepalive);
    };
  }, [flushReadingPosition]);

  const queueReadingPosition = useCallback((id: string, position: ReadingPosition, activeSeconds = 0) => {
    const lastSynced = lastSyncedProgressRef.current;
    if (activeSeconds === 0 && lastSynced?.id === id && positionsAreClose(lastSynced.position, position)) return;
    const versionedPosition = {
      ...position,
      revision: lastSynced?.id === id ? lastSynced.position.revision : position.revision,
    };
    const alreadyPending = pendingProgressRef.current;
    if (alreadyPending?.id === id) {
      pendingProgressRef.current = {
        id,
        position: versionedPosition,
        activeSeconds: alreadyPending.activeSeconds + activeSeconds,
      };
    } else {
      pendingProgressRef.current = { id, position: versionedPosition, activeSeconds };
    }

    setProgressSyncState("pending");
    if (progressTimerRef.current !== null) window.clearTimeout(progressTimerRef.current);
    progressTimerRef.current = window.setTimeout(() => {
      void flushReadingPosition();
    }, 1400);
  }, [flushReadingPosition]);

  useEffect(() => {
    let frame = 0;
    const updateProgress = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const paper = paperRef.current;
        if (!paper) return;
        const position = measureReadingPosition(paper);
        setRemainingPercent(100 - position.progress);
        if (activeCloudId && !restoringPositionRef.current) {
          queueReadingPosition(activeCloudId, position);
        }
      });
    };

    updateProgress();
    window.addEventListener("scroll", updateProgress, { passive: true });
    window.addEventListener("resize", updateProgress);
    const observer = new ResizeObserver(updateProgress);
    if (paperRef.current) observer.observe(paperRef.current);

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", updateProgress);
      window.removeEventListener("resize", updateProgress);
      observer.disconnect();
    };
  }, [activeCloudId, fontSize, lineHeight, queueReadingPosition, renderedHtml, widthMode]);

  useEffect(() => {
    const markActive = () => {
      lastInteractionRef.current = Date.now();
    };
    const heartbeat = window.setInterval(() => {
      if (
        !activeCloudId
        || managerOpen
        || pasteOpen
        || document.visibilityState !== "visible"
        || Date.now() - lastInteractionRef.current > 90_000
      ) return;
      const paper = paperRef.current;
      if (!paper) return;
      queueReadingPosition(activeCloudId, measureReadingPosition(paper), 30);
    }, 30_000);
    window.addEventListener("scroll", markActive, { passive: true });
    window.addEventListener("pointerdown", markActive, { passive: true });
    window.addEventListener("keydown", markActive);
    return () => {
      window.clearInterval(heartbeat);
      window.removeEventListener("scroll", markActive);
      window.removeEventListener("pointerdown", markActive);
      window.removeEventListener("keydown", markActive);
    };
  }, [activeCloudId, managerOpen, pasteOpen, queueReadingPosition]);

  useEffect(() => {
    const pending = pendingRestoreRef.current;
    if (!pending || pending.id !== activeCloudId || !renderedHtml) return;
    let innerFrame = 0;
    const outerFrame = window.requestAnimationFrame(() => {
      innerFrame = window.requestAnimationFrame(() => {
        const paper = paperRef.current;
        if (!paper) return;
        window.scrollTo({ top: targetScrollPosition(paper, pending.position), behavior: "auto" });
        setRemainingPercent(100 - pending.position.progress);
        lastSyncedProgressRef.current = pending;
        pendingRestoreRef.current = null;
        window.requestAnimationFrame(() => {
          restoringPositionRef.current = false;
          setProgressSyncState("saved");
        });
      });
    });
    return () => {
      window.cancelAnimationFrame(outerFrame);
      window.cancelAnimationFrame(innerFrame);
    };
  }, [activeCloudId, renderedHtml, restoreSequence]);

  useEffect(() => {
    const flushBeforeLeaving = () => {
      void flushReadingPosition(true);
    };
    const flushWhenHidden = () => {
      if (document.visibilityState === "hidden") flushBeforeLeaving();
    };
    window.addEventListener("pagehide", flushBeforeLeaving);
    document.addEventListener("visibilitychange", flushWhenHidden);
    return () => {
      window.removeEventListener("pagehide", flushBeforeLeaving);
      document.removeEventListener("visibilitychange", flushWhenHidden);
    };
  }, [flushReadingPosition]);

  useEffect(() => {
    const retryWhenOnline = () => {
      if (!pendingProgressRef.current) return;
      progressRetryCountRef.current = 0;
      void flushReadingPosition();
    };
    window.addEventListener("online", retryWhenOnline);
    return () => window.removeEventListener("online", retryWhenOnline);
  }, [flushReadingPosition]);

  useEffect(() => {
    if (!documentNotice) return;
    const timer = window.setTimeout(() => setDocumentNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [documentNotice]);

  const announceDocument = (name: string, detail: string) => {
    setDocumentNotice({ name, detail });
  };

  const loadFile = useCallback(async (file?: File) => {
    if (!file) return;
    const isMarkdown = /\.(md|markdown)$/i.test(file.name) || file.type === "text/markdown";
    if (!isMarkdown) {
      setStatus(".md または .markdown ファイルを選んでください");
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setStatus("3MB以下のMarkdownファイルを選んでください");
      return;
    }
    try {
      void flushReadingPosition();
      setStatus(`${file.name} を読み込んでいます…`);
      setMarkdown(await file.text());
      setFileName(file.name);
      setActiveCloudId(null);
      setActiveCloudFolderId(null);
      setProgressSyncState("local");
      pendingRestoreRef.current = null;
      restoringPositionRef.current = false;
      setSavedSnapshot(null);
      setLocalUnsaved(false);
      setStatus(`${file.name} を端末内で読み込みました`);
      setDocumentNotice({ name: file.name, detail: "端末のファイルに切り替えました" });
      setMenuOpen(false);
      requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" }));
    } catch {
      setStatus("ファイルを読み込めませんでした");
    }
  }, [flushReadingPosition]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "o") {
        event.preventDefault();
        fileInput.current?.click();
      }
      if (event.key === "Escape") {
        setMenuOpen(false);
        setSettingsOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const width = useMemo(
    () => ({ narrow: "680px", standard: "820px", wide: "1040px" })[widthMode],
    [widthMode],
  );

  const isCloudDirty = useMemo(
    () => !savedSnapshot || savedSnapshot.name !== fileName || savedSnapshot.content !== markdown,
    [fileName, markdown, savedSnapshot],
  );
  const hasUnsavedDocument = shouldConfirmDocumentSwitch(localUnsaved, activeCloudId, isCloudDirty);

  useEffect(() => {
    if (!hasUnsavedDocument) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [hasUnsavedDocument]);

  const progressSyncLabel = useMemo(() => {
    if (!activeCloudId) return "端末内で表示中";
    if (progressSyncState === "pending" || progressSyncState === "saving") return "読書位置を同期中…";
    if (progressSyncState === "error") return "読書位置を同期できません";
    return "読書位置を自動同期";
  }, [activeCloudId, progressSyncState]);

  const captureSelection = () => {
    window.setTimeout(() => {
      const selected = window.getSelection()?.toString().trim().replace(/\s+/g, " ") || "";
      if (selected && selected.length <= 80) setDictionaryWord(selected);
    }, 0);
  };

  const copyMarkdown = async () => {
    await navigator.clipboard.writeText(markdown);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const openPasteDialog = () => {
    setDraftMarkdown("");
    setPasteOpen(true);
    setMenuOpen(false);
  };

  const fetchCloudDocuments = useCallback(async (options?: {
    page?: number;
    query?: string;
    folder?: FolderFilter;
  }) => {
    setCloudLoading(true);
    setCloudError("");
    try {
      const range = dashboardRange();
      const targetPage = options?.page ?? cloudPagination.page;
      const targetQuery = options?.query ?? cloudSearch;
      const targetFolder = options?.folder ?? folderFilter;
      const params = new URLSearchParams({
        page: String(targetPage),
        pageSize: "50",
        folder: targetFolder,
      });
      if (targetQuery.trim()) params.set("q", targetQuery.trim());
      const [documentPayload, folderPayload, dashboardPayload] = await Promise.all([
        apiRequest<{
          documents: CloudDocumentSummary[];
          usage: CloudUsage;
          pagination: DocumentPagination;
          folderCounts: FolderCounts;
          user: { displayName: string };
        }>(`/api/documents?${params.toString()}`),
        apiRequest<{ folders: StudyFolder[] }>("/api/folders"),
        apiRequest<DashboardData>(`/api/dashboard?from=${range.from}&to=${range.to}`),
      ]);
      setCloudDocuments(documentPayload.documents);
      setCloudUsage(documentPayload.usage);
      setCloudPagination(documentPayload.pagination.page > documentPayload.pagination.totalPages
        ? {
            ...documentPayload.pagination,
            page: documentPayload.pagination.totalPages,
            hasPrevious: documentPayload.pagination.totalPages > 1,
            hasNext: false,
          }
        : documentPayload.pagination);
      setFolderCounts(documentPayload.folderCounts);
      setCloudUser(documentPayload.user.displayName);
      setStudyFolders(folderPayload.folders);
      setDashboard(dashboardPayload);
    } catch (error) {
      setCloudError(error instanceof Error ? error.message : "学習データを取得できませんでした");
    } finally {
      setCloudLoading(false);
    }
  }, [cloudPagination.page, cloudSearch, folderFilter]);

  useEffect(() => {
    if (!managerOpen || managerView !== "library") return;
    const timer = window.setTimeout(() => {
      void fetchCloudDocuments();
    }, cloudSearch.trim() ? 280 : 0);
    return () => window.clearTimeout(timer);
  }, [cloudPagination.page, cloudSearch, fetchCloudDocuments, folderFilter, managerOpen, managerView]);

  const openCloudManager = () => {
    setManagerOpen(true);
    setManagerView("dashboard");
    setPasteOpen(false);
    setMenuOpen(false);
    void fetchCloudDocuments({ page: 1 });
  };

  const saveToCloud = async () => {
    if (!markdown.trim()) return false;
    setCloudSaving(true);
    setCloudError("");
    try {
      const readingPosition = paperRef.current
        ? measureReadingPosition(paperRef.current)
        : { progress: 0, anchorId: null, anchorRatio: 0, updatedAt: null, revision: 0 };
      const targetFolderId = activeCloudId
        ? activeCloudFolderId
        : folderFilter !== "all" && folderFilter !== "unfiled" ? folderFilter : null;
      const payload = await apiRequest<{ document: CloudDocument }>("/api/documents", {
        method: activeCloudId ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: activeCloudId,
          name: fileName,
          content: markdown,
          folderId: targetFolderId,
          readingPosition,
          baseRevision: savedSnapshot?.revision,
          studyDate: localDateString(),
        }),
      });
      setActiveCloudId(payload.document.id);
      setActiveCloudFolderId(payload.document.folderId);
      setFileName(payload.document.name);
      setSavedSnapshot({
        name: payload.document.name,
        content: payload.document.content,
        revision: payload.document.revision,
      });
      setLocalUnsaved(false);
      lastSyncedProgressRef.current = {
        id: payload.document.id,
        position: payload.document.readingPosition,
      };
      setProgressSyncState("saved");
      setStatus(`${payload.document.name} をクラウドに保存しました`);
      await fetchCloudDocuments();
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "保存できませんでした";
      setCloudError(message);
      setStatus(message);
      return false;
    } finally {
      setCloudSaving(false);
    }
  };

  const loadCloudDocument = async (id: string) => {
    setCloudLoading(true);
    setCloudError("");
    try {
      await flushReadingPosition();
      const payload = await apiRequest<{ document: CloudDocument }>(`/api/documents?id=${encodeURIComponent(id)}`);
      const item = payload.document;
      const hasSavedPosition = Boolean(item.readingPosition.updatedAt);
      if (hasSavedPosition) {
        restoringPositionRef.current = true;
        pendingRestoreRef.current = { id: item.id, position: item.readingPosition };
      } else {
        restoringPositionRef.current = false;
        pendingRestoreRef.current = null;
      }
      setMarkdown(item.content);
      setFileName(item.name);
      setActiveCloudId(item.id);
      setActiveCloudFolderId(item.folderId);
      setSavedSnapshot({ name: item.name, content: item.content, revision: item.revision });
      setLocalUnsaved(false);
      setProgressSyncState("saved");
      setStatus(hasSavedPosition ? `${item.name} を前回の読書位置から開きました` : `${item.name} をクラウドから開きました`);
      announceDocument(item.name, hasSavedPosition ? "前回の読書位置から再開しました" : "クラウド文書に切り替えました");
      setManagerOpen(false);
      if (hasSavedPosition) {
        setRestoreSequence((current) => current + 1);
      } else {
        requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" }));
      }
    } catch (error) {
      setCloudError(error instanceof Error ? error.message : "文書を開けませんでした");
    } finally {
      setCloudLoading(false);
    }
  };

  const renameCloudDocument = async (id: string) => {
    if (!renameValue.trim()) return;
    setCloudSaving(true);
    setCloudError("");
    try {
      const payload = await apiRequest<{ id: string; name: string; revision: number }>("/api/documents", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, name: renameValue }),
      });
      if (activeCloudId === id) {
        setFileName(payload.name);
        setSavedSnapshot((current) => current
          ? { ...current, name: payload.name, revision: payload.revision }
          : current);
      }
      setRenameId(null);
      await fetchCloudDocuments();
    } catch (error) {
      setCloudError(error instanceof Error ? error.message : "名前を変更できませんでした");
    } finally {
      setCloudSaving(false);
    }
  };

  const createStudyFolder = async () => {
    const name = newFolderName.trim();
    if (!name) return;
    setCloudSaving(true);
    setCloudError("");
    try {
      const colors = ["indigo", "cyan", "emerald", "amber", "rose", "violet"];
      const payload = await apiRequest<{ folder: StudyFolder }>("/api/folders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, color: colors[studyFolders.length % colors.length] }),
      });
      setNewFolderName("");
      setNewFolderOpen(false);
      setFolderFilter(payload.folder.id);
      setCloudPagination((current) => ({ ...current, page: 1 }));
      await fetchCloudDocuments();
    } catch (error) {
      setCloudError(error instanceof Error ? error.message : "科目フォルダを作成できませんでした");
    } finally {
      setCloudSaving(false);
    }
  };

  const renameStudyFolder = async (folder: StudyFolder) => {
    const name = editFolderName.trim();
    if (!name) return;
    setCloudSaving(true);
    setCloudError("");
    try {
      await apiRequest<{ folder: StudyFolder }>("/api/folders", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: folder.id, name, color: folder.color }),
      });
      setEditFolderId(null);
      setEditFolderName("");
      await fetchCloudDocuments();
    } catch (error) {
      setCloudError(error instanceof Error ? error.message : "科目名を変更できませんでした");
    } finally {
      setCloudSaving(false);
    }
  };

  const deleteStudyFolder = async (id: string) => {
    setCloudSaving(true);
    setCloudError("");
    try {
      await apiRequest<{ deleted: true }>(`/api/folders?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (folderFilter === id) setFolderFilter("unfiled");
      if (activeCloudId && activeCloudFolderId === id) {
        const refreshed = await apiRequest<{ document: CloudDocument }>(
          `/api/documents?id=${encodeURIComponent(activeCloudId)}`,
        );
        setActiveCloudFolderId(null);
        setSavedSnapshot((current) => current
          ? { ...current, revision: refreshed.document.revision }
          : current);
      }
      setDeleteFolderId(null);
      await fetchCloudDocuments();
    } catch (error) {
      setCloudError(error instanceof Error ? error.message : "科目フォルダを削除できませんでした");
    } finally {
      setCloudSaving(false);
    }
  };

  const moveCloudDocument = async (id: string, folderId: string | null) => {
    setCloudSaving(true);
    setCloudError("");
    try {
      const payload = await apiRequest<{ id: string; folderId: string | null; revision: number }>("/api/documents", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, folderId }),
      });
      if (activeCloudId === id) {
        setActiveCloudFolderId(payload.folderId);
        setSavedSnapshot((current) => current ? { ...current, revision: payload.revision } : current);
      }
      setMoveDocumentId(null);
      await fetchCloudDocuments();
    } catch (error) {
      setCloudError(error instanceof Error ? error.message : "文書を移動できませんでした");
    } finally {
      setCloudSaving(false);
    }
  };

  const openSubjectFolder = (folderId: string | null) => {
    setFolderFilter(folderId ?? "unfiled");
    setCloudPagination((current) => ({ ...current, page: 1 }));
    setManagerView("library");
    setCloudSearch("");
  };

  const deleteCloudDocument = async (id: string) => {
    setCloudSaving(true);
    setCloudError("");
    try {
      await apiRequest<{ deleted: true }>(`/api/documents?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      setCloudDocuments((items) => items.filter((item) => item.id !== id));
      if (activeCloudId === id) {
        if (progressTimerRef.current !== null) window.clearTimeout(progressTimerRef.current);
        progressTimerRef.current = null;
        pendingProgressRef.current = null;
        setActiveCloudId(null);
        setActiveCloudFolderId(null);
        setProgressSyncState("local");
        pendingRestoreRef.current = null;
        restoringPositionRef.current = false;
        setSavedSnapshot(null);
        setLocalUnsaved(true);
        setStatus("クラウド上の文書を削除しました。現在の表示は端末内に残っています");
      }
      setDeleteConfirmId(null);
      await fetchCloudDocuments();
    } catch (error) {
      setCloudError(error instanceof Error ? error.message : "削除できませんでした");
    } finally {
      setCloudSaving(false);
    }
  };

  const performDocumentAction = async (action: PendingDocumentAction) => {
    setPendingDocumentAction(null);
    if (action.kind === "cloud") {
      await loadCloudDocument(action.id);
      return;
    }
    if (action.kind === "file") {
      await loadFile(action.file);
      return;
    }

    await flushReadingPosition();
    const isPaste = action.kind === "paste";
    const nextMarkdown = isPaste ? action.markdown : "# 無題のMarkdown\n\n";
    const nextName = isPaste ? "貼り付け.md" : "無題.md";
    setMarkdown(nextMarkdown);
    setFileName(nextName);
    setActiveCloudId(null);
    setActiveCloudFolderId(null);
    setProgressSyncState("local");
    pendingRestoreRef.current = null;
    restoringPositionRef.current = false;
    setSavedSnapshot(null);
    setLocalUnsaved(true);
    setStatus(isPaste
      ? "貼り付けたMarkdownを端末内でプレビューしています"
      : "新しいMarkdownを作成しました。クラウドにはまだ保存されていません");
    announceDocument(nextName, isPaste ? "貼り付けた内容に切り替えました" : "新しい文書に切り替えました");
    setManagerOpen(false);
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  };

  const requestDocumentAction = (action: PendingDocumentAction) => {
    if (hasUnsavedDocument) {
      setPendingDocumentAction(action);
      return;
    }
    void performDocumentAction(action);
  };

  const cancelDocumentAction = () => {
    if (pendingDocumentAction?.kind === "paste") setPasteOpen(true);
    setPendingDocumentAction(null);
  };

  const discardAndContinue = () => {
    const action = pendingDocumentAction;
    if (!action) return;
    setLocalUnsaved(false);
    void performDocumentAction(action);
  };

  const saveAndContinue = async () => {
    const action = pendingDocumentAction;
    if (!action) return;
    const saved = await saveToCloud();
    if (saved) await performDocumentAction(action);
  };

  const applyPastedMarkdown = () => {
    if (!draftMarkdown.trim()) return;
    setPasteOpen(false);
    requestDocumentAction({ kind: "paste", markdown: draftMarkdown });
  };

  const openCloudDocument = (id: string) => {
    requestDocumentAction({ kind: "cloud", id });
  };

  const createBlankDocument = () => {
    requestDocumentAction({ kind: "blank" });
  };

  const requestReadFile = (file?: File) => {
    if (file) requestDocumentAction({ kind: "file", file });
  };

  const scrollToHeading = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    setMenuOpen(false);
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand" aria-label="Markdown Reader">
          <span className="brand-mark">MD</span>
          <span className="brand-name">MARKDOWN READER</span>
          <span className="local-badge"><ShieldCheck size={15} /> 学習記録を同期</span>
        </div>
        <div className="top-actions">
          <button className="header-button" onClick={() => fileInput.current?.click()}>
            <FolderOpen size={19} /><span>新しいファイル</span>
          </button>
          <button className="header-button" onClick={openPasteDialog}>
            <ClipboardPaste size={19} /><span>貼り付け</span>
          </button>
          <button className={`header-button cloud-header-button ${activeCloudId && !isCloudDirty ? "is-synced" : ""}`} onClick={openCloudManager}>
            <LayoutDashboard size={19} /><span>学習ダッシュボード</span>
          </button>
          <button className="icon-button settings-button" aria-label="表示設定" aria-expanded={settingsOpen} onClick={() => setSettingsOpen(!settingsOpen)}>
            <Settings2 size={20} />
          </button>
          <button className="icon-button mobile-menu-button" aria-label="メニュー" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
            {menuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
      </header>

      <input
        ref={fileInput}
        className="sr-only"
        type="file"
        accept=".md,.markdown,text/markdown"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          requestReadFile(file);
        }}
      />

      <div className="reader-layout">
        <aside className={`sidebar ${menuOpen ? "is-open" : ""}`}>
          <button className="sidebar-close" onClick={() => setMenuOpen(false)} aria-label="サイドバーを閉じる"><PanelLeftClose size={20} /></button>
          <section
            className={`drop-zone ${dragging ? "is-dragging" : ""}`}
            onDragEnter={(event) => { event.preventDefault(); setDragging(true); }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={(event) => { if (event.currentTarget === event.target) setDragging(false); }}
            onDrop={(event) => { event.preventDefault(); setDragging(false); requestReadFile(event.dataTransfer.files[0]); }}
          >
            <FileText size={42} strokeWidth={1.5} />
            <h2>Markdownをドロップ</h2>
            <p>または端末から選択</p>
            <button className="primary-button" onClick={() => fileInput.current?.click()}><FolderOpen size={18} /> .mdファイルを選ぶ</button>
            <button className="paste-link-button" onClick={openPasteDialog}><ClipboardPaste size={16} /> Markdownを貼り付ける</button>
          </section>

          <div className="file-card">
            <FileText size={24} />
            <div><strong>{fileName}</strong><span><Check size={14} /> プレビュー中</span></div>
          </div>

          <section className="side-section outline-section">
            <h2>ドキュメントの構成</h2>
            <nav aria-label="見出し一覧">
              {outline.length ? outline.map((item) => (
                <button key={item.id} className={`outline-link level-${item.level}`} onClick={() => scrollToHeading(item.id)}>{item.text}</button>
              )) : <p className="empty-note">見出しはありません</p>}
            </nav>
          </section>

          <section className="side-section dictionary-section">
            <h2><BookOpen size={17} /> 辞書</h2>
            <p>本文の語句を選択すると入ります</p>
            <label className="dictionary-input">
              <Search size={16} />
              <input value={dictionaryWord} onChange={(event) => setDictionaryWord(event.target.value)} placeholder="調べたい語句" />
            </label>
            <div className="dictionary-links" aria-label="辞書の検索先">
              <a className={!dictionaryWord ? "disabled" : ""} href={dictionaryWord ? `https://www.weblio.jp/content/${encodeURIComponent(dictionaryWord)}` : undefined} target="_blank" rel="noopener noreferrer">Weblio</a>
              <a className={!dictionaryWord ? "disabled" : ""} href={dictionaryWord ? `https://ja.wiktionary.org/wiki/${encodeURIComponent(dictionaryWord)}` : undefined} target="_blank" rel="noopener noreferrer">Wiktionary</a>
              <a className={!dictionaryWord ? "disabled" : ""} href={dictionaryWord ? `https://dictionary.cambridge.org/dictionary/english/${encodeURIComponent(dictionaryWord.toLowerCase())}` : undefined} target="_blank" rel="noopener noreferrer">英英辞典</a>
            </div>
          </section>

          <div className="privacy-note"><ShieldCheck size={18} /><span>通常は端末内で処理<br />クラウド文書は読書位置も同期</span></div>
        </aside>

        {menuOpen && <button className="sidebar-backdrop" aria-label="メニューを閉じる" onClick={() => setMenuOpen(false)} />}

        <main className="workspace">
          <div className={`reading-toolbar ${settingsOpen ? "is-open" : ""}`}>
            <div className="document-meta">
              <FileText size={19} />
              <span className="document-meta-copy">
                <strong>{fileName}</strong>
                <small className={progressSyncState === "error" ? "sync-error" : ""}>{progressSyncLabel}</small>
              </span>
            </div>
            <div className="reading-progress" aria-label={`読了まで残り${remainingPercent}パーセント`}>
              <span className="reading-progress-label">読了まで</span>
              <strong>残り {remainingPercent}%</strong>
              <span className="reading-progress-track" aria-hidden="true">
                <span style={{ width: `${100 - remainingPercent}%` }} />
              </span>
            </div>
            <div className="reading-controls">
              <div className="stepper" aria-label={`文字サイズ ${fontSize}px`}>
                <button onClick={() => setFontSize(Math.max(14, fontSize - 1))} aria-label="文字を小さく"><Minus size={16} /></button>
                <span>{fontSize}px</span>
                <button onClick={() => setFontSize(Math.min(24, fontSize + 1))} aria-label="文字を大きく"><Plus size={16} /></button>
              </div>
              <label className="line-height-control">行間
                <select value={lineHeight} onChange={(event) => setLineHeight(Number(event.target.value))}>
                  <option value="1.6">狭い</option>
                  <option value="1.9">標準</option>
                  <option value="2.15">広い</option>
                </select><ChevronDown size={14} />
              </label>
              <div className="width-control" aria-label="本文幅">
                {(["narrow", "standard", "wide"] as WidthMode[]).map((mode) => (
                  <button key={mode} className={widthMode === mode ? "active" : ""} onClick={() => setWidthMode(mode)}>{({ narrow: "狭", standard: "標準", wide: "広" })[mode]}</button>
                ))}
              </div>
              <button
                className={`cloud-save-button ${activeCloudId && !isCloudDirty ? "is-synced" : ""}`}
                onClick={() => void saveToCloud()}
                disabled={cloudSaving || !isCloudDirty}
                aria-label={activeCloudId ? (isCloudDirty ? "クラウドへ上書き保存" : "クラウド保存済み") : "クラウドへ保存"}
              >
                {cloudSaving ? <Loader2 className="spin" size={16} /> : activeCloudId && !isCloudDirty ? <Check size={16} /> : <Save size={16} />}
                <span>{activeCloudId ? (isCloudDirty ? "上書き保存" : "保存済み") : "クラウド保存"}</span>
              </button>
              <button className="copy-button" onClick={copyMarkdown} aria-label={copied ? "Markdownをコピーしました" : "Markdownをコピー"}>{copied ? <Check size={16} /> : <Copy size={16} />}<span>{copied ? "コピー済み" : "Markdownをコピー"}</span></button>
            </div>
          </div>

          <p className="status" role="status" aria-live="polite">{status}</p>

          <article
            ref={paperRef}
            className="paper"
            style={{ "--reader-size": `${fontSize}px`, "--reader-line": lineHeight, "--reader-width": width } as React.CSSProperties}
            onMouseUp={captureSelection}
            onTouchEnd={captureSelection}
          >
            <div className="markdown-body" dangerouslySetInnerHTML={{ __html: renderedHtml }} />
          </article>
        </main>
      </div>

      <nav className="mobile-actionbar" aria-label="文書の操作">
        <button onClick={() => fileInput.current?.click()}>
          <FolderOpen size={21} /><span>ファイル</span>
        </button>
        <button onClick={openPasteDialog}>
          <ClipboardPaste size={21} /><span>貼り付け</span>
        </button>
        <button className={managerOpen ? "active" : ""} aria-pressed={managerOpen} onClick={openCloudManager}>
          <LayoutDashboard size={21} /><span>学習</span>
        </button>
        <button className={menuOpen ? "active" : ""} aria-pressed={menuOpen} onClick={() => { setMenuOpen(!menuOpen); setSettingsOpen(false); }}>
          <Menu size={21} /><span>目次</span>
        </button>
        <button className={settingsOpen ? "active" : ""} aria-pressed={settingsOpen} onClick={() => { setSettingsOpen(!settingsOpen); setMenuOpen(false); }}>
          <Settings2 size={21} /><span>表示</span>
        </button>
      </nav>

      {documentNotice && (
        <div className="document-toast" role="status" aria-live="polite">
          <span className="document-toast-icon"><Check size={20} strokeWidth={3} /></span>
          <span className="document-toast-copy">
            <strong>{documentNotice.name}</strong>
            <small>{documentNotice.detail}</small>
          </span>
          <button onClick={() => setDocumentNotice(null)} aria-label="通知を閉じる"><X size={18} /></button>
        </div>
      )}

      {pasteOpen && (
        <div className="paste-backdrop" role="presentation">
          <section ref={pasteDialogRef} className="paste-dialog" role="dialog" aria-modal="true" aria-labelledby="paste-title">
            <div className="paste-dialog-header">
              <div>
                <span className="dialog-kicker"><ClipboardPaste size={15} /> 直接入力</span>
                <h2 id="paste-title">Markdownを貼り付ける</h2>
              </div>
              <button className="dialog-close" onClick={() => setPasteOpen(false)} aria-label="貼り付け画面を閉じる"><X size={21} /></button>
            </div>
            <p className="paste-description">コピーしたMarkdownを下に貼り付けてください。内容はサーバーへ送信されません。</p>
            <label className="paste-field">
              <span>Markdown本文</span>
              <textarea
                ref={pasteInitialFocusRef}
                value={draftMarkdown}
                onChange={(event) => setDraftMarkdown(event.target.value)}
                placeholder={"# 見出し\n\nここにMarkdownを貼り付けます。"}
                spellCheck={false}
              />
            </label>
            <div className="paste-dialog-footer">
              <span>{draftMarkdown.length.toLocaleString()}文字</span>
              <div>
                <button className="dialog-secondary" onClick={() => setPasteOpen(false)}>キャンセル</button>
                <button className="dialog-primary" disabled={!draftMarkdown.trim()} onClick={applyPastedMarkdown}>プレビューに反映</button>
              </div>
            </div>
          </section>
        </div>
      )}

      {managerOpen && (
        <div className="paste-backdrop cloud-backdrop" role="presentation">
          <section ref={managerDialogRef} className="cloud-dialog" role="dialog" aria-modal="true" aria-labelledby="cloud-title">
            <div className="cloud-dialog-header">
              <div>
                <span className="dialog-kicker"><BarChart3 size={15} /> 過去7日間</span>
                <h2 id="cloud-title">学習ダッシュボード</h2>
                <p>{cloudUser ? `${cloudUser}さんの学習記録` : "科目・教材・読書位置を端末間で同期します"}</p>
              </div>
              <button ref={managerInitialFocusRef} className="dialog-close" onClick={() => setManagerOpen(false)} aria-label="学習ダッシュボードを閉じる"><X size={21} /></button>
            </div>

            <div className="manager-tabs" role="tablist" aria-label="ダッシュボードの表示">
              <button
                className={managerView === "dashboard" ? "active" : ""}
                role="tab"
                aria-selected={managerView === "dashboard"}
                onClick={() => setManagerView("dashboard")}
              >
                <LayoutDashboard size={17} /> 概要
              </button>
              <button
                className={managerView === "library" ? "active" : ""}
                role="tab"
                aria-selected={managerView === "library"}
                onClick={() => setManagerView("library")}
              >
                <Library size={17} /> 科目と教材
              </button>
              <button className="manager-refresh" onClick={() => void fetchCloudDocuments()} disabled={cloudLoading} aria-label="学習データを更新">
                <RefreshCw className={cloudLoading ? "spin" : ""} size={17} />
              </button>
            </div>

            {cloudError && (
              <div className="cloud-error" role="alert">
                <span>{cloudError}</span>
                {cloudError.includes("サインイン") && <a href="/signin-with-chatgpt?return_to=%2F">ChatGPTでサインイン</a>}
              </div>
            )}

            <div className={`manager-content ${managerView === "library" ? "is-library" : ""}`}>
              {cloudLoading && !dashboard && !cloudDocuments.length ? (
                <div className="cloud-empty manager-loading"><Loader2 className="spin" size={26} /><p>学習データを読み込んでいます</p></div>
              ) : managerView === "dashboard" ? (
                <div className="dashboard-view">
                  <section className="last-read-section">
                    <div className="section-heading">
                      <div>
                        <span className="section-eyebrow">CONTINUE</span>
                        <h3>最後に開いた教材</h3>
                      </div>
                    </div>
                    {dashboard?.lastOpened ? (
                      <button className="last-read-card" onClick={() => void openCloudDocument(dashboard.lastOpened!.id)}>
                        <span className={`subject-mark color-${dashboard.lastOpened.folderColor}`}><Folder size={20} /></span>
                        <span className="last-read-copy">
                          <small>{dashboard.lastOpened.folderName}</small>
                          <strong>{dashboard.lastOpened.name}</strong>
                          <span>{formatCloudDate(dashboard.lastOpened.lastOpenedAt)} · 続き {dashboard.lastOpened.progress}%</span>
                        </span>
                        <span className={`reading-status status-${dashboard.lastOpened.readingStatus}`}>
                          {dashboard.lastOpened.readingStatus === "completed"
                            ? <CheckCircle2 size={16} />
                            : dashboard.lastOpened.readingStatus === "in_progress"
                              ? <CircleEllipsis size={16} />
                              : <Circle size={16} />}
                          {readingStatusLabel(dashboard.lastOpened.readingStatus)}
                        </span>
                      </button>
                    ) : (
                      <div className="dashboard-empty-card"><BookOpen size={24} /><span>クラウド教材を開くと、ここからすぐ再開できます。</span></div>
                    )}
                  </section>

                  <section className="weekly-overview">
                    <div className="section-heading">
                      <div>
                        <span className="section-eyebrow">LAST 7 DAYS</span>
                        <h3>今週の学習</h3>
                      </div>
                      <span className="range-label">{dashboard?.range.from.replaceAll("-", ".")} — {dashboard?.range.to.replaceAll("-", ".")}</span>
                    </div>
                    <div className="metric-grid">
                      <article className="metric-card primary">
                        <span>勉強時間</span>
                        <strong>{formatDuration(dashboard?.totals.seconds ?? 0)}</strong>
                        <small>{dashboard?.totals.studyDays ?? 0}日学習</small>
                      </article>
                      <article className="metric-card">
                        <span>読み進めた量</span>
                        <strong>{formatInformationAmount(dashboard?.totals.readCharacters ?? 0)}</strong>
                        <small>進捗の増加から算出</small>
                      </article>
                      <article className="metric-card">
                        <span>読了した教材</span>
                        <strong>{dashboard?.totals.completedDocuments ?? 0}<em>本</em></strong>
                        <small>98%以上で読了</small>
                      </article>
                    </div>
                  </section>

                  <section className="subject-balance">
                    <div className="section-heading">
                      <div>
                        <span className="section-eyebrow">BALANCE</span>
                        <h3>科目ごとの学習バランス</h3>
                      </div>
                      <div className="section-heading-actions">
                        <span className="range-label">勉強時間の割合</span>
                        <button onClick={() => { setManagerView("library"); setNewFolderOpen(true); }}>
                          <FolderPlus size={15} /> 科目を追加
                        </button>
                      </div>
                    </div>
                    <div className="subject-grid">
                      {dashboard?.subjects.length ? dashboard.subjects.map((subject) => (
                        <button
                          className={`subject-card color-${subject.color}`}
                          key={subject.folderId ?? "unfiled"}
                          onClick={() => openSubjectFolder(subject.folderId)}
                        >
                          <span className="subject-card-top">
                            <span className="subject-mark"><Folder size={19} /></span>
                            <span className="subject-name"><strong>{subject.name}</strong><small>{subject.documentCount}教材</small></span>
                            <strong className="subject-percent">{subject.percentage}%</strong>
                          </span>
                          <span className="subject-time">{formatDuration(subject.seconds)}<small> · {formatInformationAmount(subject.readCharacters)}</small></span>
                          <span className="subject-balance-track" aria-hidden="true">
                            <span style={{ width: `${subject.percentage}%` }} />
                          </span>
                          <span className="subject-status-counts">
                            <span><CircleEllipsis size={13} />途中 {subject.inProgressCount}</span>
                            <span><CheckCircle2 size={13} />読了 {subject.completedCount}</span>
                          </span>
                        </button>
                      )) : (
                        <div className="dashboard-empty-card wide">
                          <FolderPlus size={24} />
                          <span>科目フォルダを作ると、学習の偏りが見えるようになります。</span>
                          <button onClick={() => { setManagerView("library"); setNewFolderOpen(true); }}>最初の科目を作る</button>
                        </div>
                      )}
                    </div>
                    <p className="metric-note">「読み進めた量」は、各教材で初めて到達した進捗と本文の文字数から算出する目安です。スクロールだけで完全な理解を意味するものではありません。</p>
                  </section>
                </div>
              ) : (
                <div className="library-view">
                  <aside className="folder-panel" aria-label="科目フォルダ">
                    <div className="folder-panel-heading">
                      <strong>学習科目</strong>
                      <button className="folder-add-button" onClick={() => setNewFolderOpen(true)}>
                        <FolderPlus size={15} /><span>科目を追加</span>
                      </button>
                    </div>
                    <div className="folder-list">
                      {newFolderOpen && (
                        <div className="new-folder-form">
                          <input autoFocus value={newFolderName} onChange={(event) => setNewFolderName(event.target.value)} placeholder="例：Java" aria-label="新しい科目名" />
                          <button onClick={() => void createStudyFolder()} disabled={cloudSaving || !newFolderName.trim()}>作成</button>
                          <button onClick={() => { setNewFolderOpen(false); setNewFolderName(""); }}>戻る</button>
                        </div>
                      )}
                      <button
                        className={`folder-filter ${folderFilter === "all" ? "active" : ""}`}
                        onClick={() => { setFolderFilter("all"); setCloudPagination((current) => ({ ...current, page: 1 })); }}
                      >
                        <Library size={17} /><span>すべての教材</span><small>{folderCounts.total}</small>
                      </button>
                      {studyFolders.map((folder) => (
                        <div className={`folder-row ${folderFilter === folder.id ? "active" : ""}`} key={folder.id}>
                          <button
                            className="folder-filter"
                            onClick={() => { setFolderFilter(folder.id); setCloudPagination((current) => ({ ...current, page: 1 })); }}
                          >
                            <span className={`folder-dot color-${folder.color}`} />
                            <span>{folder.name}</span>
                            <small>{folderCounts.byFolder[folder.id] ?? 0}</small>
                          </button>
                          <div className="folder-row-actions">
                            <button onClick={() => { setEditFolderId(folder.id); setEditFolderName(folder.name); setDeleteFolderId(null); }} aria-label={`${folder.name}の名前を変更`}><Pencil size={14} /></button>
                            <button onClick={() => { setDeleteFolderId(folder.id); setEditFolderId(null); }} aria-label={`${folder.name}を削除`}><Trash2 size={14} /></button>
                          </div>
                          {editFolderId === folder.id && (
                            <div className="folder-inline-form">
                              <input autoFocus value={editFolderName} onChange={(event) => setEditFolderName(event.target.value)} aria-label="新しい科目名" />
                              <button onClick={() => void renameStudyFolder(folder)} disabled={cloudSaving || !editFolderName.trim()}>保存</button>
                              <button onClick={() => setEditFolderId(null)}>戻る</button>
                            </div>
                          )}
                          {deleteFolderId === folder.id && (
                            <div className="folder-delete-confirm">
                              <span>中の教材は「未分類」へ移動します。</span>
                              <button onClick={() => void deleteStudyFolder(folder.id)} disabled={cloudSaving}>削除</button>
                              <button onClick={() => setDeleteFolderId(null)}>戻る</button>
                            </div>
                          )}
                        </div>
                      ))}
                      <button
                        className={`folder-filter ${folderFilter === "unfiled" ? "active" : ""}`}
                        onClick={() => { setFolderFilter("unfiled"); setCloudPagination((current) => ({ ...current, page: 1 })); }}
                      >
                        <Folder size={17} /><span>未分類</span><small>{folderCounts.unfiled}</small>
                      </button>
                    </div>
                  </aside>

                  <section className="document-panel">
                    <div className="cloud-actionbar">
                      <button className="cloud-new-button" onClick={createBlankDocument}><FilePlus2 size={17} /> 新規文書</button>
                      <button className="cloud-primary-button" onClick={() => void saveToCloud()} disabled={cloudSaving || !isCloudDirty}>
                        {cloudSaving ? <Loader2 className="spin" size={17} /> : <CloudUpload size={17} />}
                        {activeCloudId ? (isCloudDirty ? "変更を保存" : "保存済み") : "現在の文書を保存"}
                      </button>
                    </div>
                    <div className="storage-summary" aria-label={`クラウド保存は残り${cloudUsage.remainingDocuments}件`}>
                      <div className="storage-summary-top">
                        <CloudUpload size={15} />
                        <span>クラウド保存</span>
                      </div>
                      <strong>残り {cloudUsage.remainingDocuments.toLocaleString("ja-JP")}件</strong>
                      <div className="storage-summary-values">
                        <span>残り容量 {formatBytes(cloudUsage.remainingBytes)}</span>
                        <span>使用 {formatBytes(cloudUsage.usedBytes)} / {formatBytes(cloudUsage.byteLimit)}</span>
                      </div>
                      <span className="storage-track" aria-hidden="true">
                        <span style={{ width: `${Math.min(100, cloudUsage.byteLimit ? cloudUsage.usedBytes / cloudUsage.byteLimit * 100 : 0)}%` }} />
                      </span>
                      <small>保存済み {cloudUsage.documentCount} / {cloudUsage.documentLimit.toLocaleString("ja-JP")}件 · 合計200MB以内 · 1ファイル最大 {formatBytes(cloudUsage.maxBytesPerDocument)}</small>
                    </div>
                    <div className="document-panel-heading">
                      <div>
                        <span>表示中の科目</span>
                        <strong>{folderFilter === "all"
                          ? "すべての教材"
                          : folderFilter === "unfiled"
                            ? "未分類"
                            : studyFolders.find((folder) => folder.id === folderFilter)?.name ?? "科目"}</strong>
                      </div>
                      <label className="cloud-search">
                        <Search size={17} />
                        <input
                          value={cloudSearch}
                          onChange={(event) => {
                            setCloudSearch(event.target.value);
                            setCloudPagination((current) => ({ ...current, page: 1 }));
                          }}
                          placeholder="教材名で検索"
                        />
                      </label>
                    </div>

                    <div className="cloud-list" aria-label="保存したMarkdown教材">
                      {cloudDocuments.length ? cloudDocuments.map((item) => (
                        <article className={`cloud-file ${activeCloudId === item.id ? "is-active" : ""}`} key={item.id}>
                          <button className="cloud-file-main" onClick={() => void openCloudDocument(item.id)}>
                            <span className={`cloud-file-icon status-${item.readingStatus}`}>
                              {item.readingStatus === "completed"
                                ? <CheckCircle2 size={21} />
                                : item.readingStatus === "in_progress"
                                  ? <CircleEllipsis size={21} />
                                  : <FileText size={21} />}
                            </span>
                            <span className="cloud-file-copy">
                              <span className="cloud-file-title-line">
                                <strong>{item.name}</strong>
                                <span className={`reading-status status-${item.readingStatus}`}>{readingStatusLabel(item.readingStatus)}</span>
                              </span>
                              <small>
                                {studyFolders.find((folder) => folder.id === item.folderId)?.name ?? "未分類"}
                                {" · "}{formatCloudDate(item.lastOpenedAt ?? item.updatedAt)} · {formatBytes(item.size)}
                              </small>
                              <span className="cloud-reading-progress">
                                <span>{item.readingStatus === "completed" ? "100%まで到達" : `${item.maxReadingProgress}%まで到達`}</span>
                                <span className="cloud-reading-track" aria-hidden="true">
                                  <span style={{ width: `${item.maxReadingProgress}%` }} />
                                </span>
                              </span>
                            </span>
                            {activeCloudId === item.id && <span className="open-badge">表示中</span>}
                          </button>

                          {renameId === item.id ? (
                            <div className="inline-action rename-action">
                              <input autoFocus value={renameValue} onChange={(event) => setRenameValue(event.target.value)} aria-label="新しいファイル名" />
                              <button onClick={() => void renameCloudDocument(item.id)} disabled={cloudSaving || !renameValue.trim()}>変更</button>
                              <button onClick={() => setRenameId(null)}>戻る</button>
                            </div>
                          ) : moveDocumentId === item.id ? (
                            <div className="inline-action move-action">
                              <span>移動先</span>
                              <select
                                defaultValue={item.folderId ?? ""}
                                onChange={(event) => void moveCloudDocument(item.id, event.target.value || null)}
                                aria-label="移動先の科目フォルダ"
                              >
                                <option value="">未分類</option>
                                {studyFolders.map((folder) => <option value={folder.id} key={folder.id}>{folder.name}</option>)}
                              </select>
                              <button onClick={() => setMoveDocumentId(null)}>戻る</button>
                            </div>
                          ) : deleteConfirmId === item.id ? (
                            <div className="inline-action delete-action">
                              <span>クラウドから削除しますか？</span>
                              <button onClick={() => void deleteCloudDocument(item.id)} disabled={cloudSaving}>削除する</button>
                              <button onClick={() => setDeleteConfirmId(null)}>戻る</button>
                            </div>
                          ) : (
                            <div className="cloud-file-actions">
                              <button onClick={() => { setMoveDocumentId(item.id); setRenameId(null); setDeleteConfirmId(null); }} aria-label={`${item.name}を別の科目へ移動`}><FolderInput size={16} /><span>移動</span></button>
                              <button onClick={() => { setRenameId(item.id); setRenameValue(item.name); setMoveDocumentId(null); setDeleteConfirmId(null); }} aria-label={`${item.name}の名前を変更`}><Pencil size={16} /><span>名前</span></button>
                              <button onClick={() => { setDeleteConfirmId(item.id); setMoveDocumentId(null); setRenameId(null); }} aria-label={`${item.name}を削除`}><Trash2 size={16} /><span>削除</span></button>
                            </div>
                          )}
                        </article>
                      )) : (
                        <div className="cloud-empty">
                          <FolderOpen size={28} />
                          <h3>{cloudSearch ? "一致する教材がありません" : "この科目に教材はまだありません"}</h3>
                          <p>{cloudSearch ? "検索語を変えてください" : "Markdownを保存するか、既存の教材をこの科目へ移動してください。"}</p>
                        </div>
                      )}
                    </div>
                    {cloudPagination.total > 0 && (
                      <nav className="cloud-pagination" aria-label="教材一覧のページ">
                        <span>
                          {(cloudPagination.page - 1) * cloudPagination.pageSize + 1}
                          〜
                          {Math.min(cloudPagination.total, cloudPagination.page * cloudPagination.pageSize)}
                          件 / 全{cloudPagination.total.toLocaleString("ja-JP")}件
                        </span>
                        <div>
                          <button
                            onClick={() => setCloudPagination((current) => ({ ...current, page: Math.max(1, current.page - 1) }))}
                            disabled={!cloudPagination.hasPrevious || cloudLoading}
                          >
                            <ChevronLeft size={16} /> 前へ
                          </button>
                          <strong>{cloudPagination.page} / {cloudPagination.totalPages}</strong>
                          <button
                            onClick={() => setCloudPagination((current) => ({ ...current, page: Math.min(current.totalPages, current.page + 1) }))}
                            disabled={!cloudPagination.hasNext || cloudLoading}
                          >
                            次へ <ChevronRight size={16} />
                          </button>
                        </div>
                      </nav>
                    )}
                  </section>
                </div>
              )}
            </div>

            <footer className="cloud-footer">
              <ShieldCheck size={16} />
              <span>勉強時間は、クラウド教材を表示し操作している時間だけを記録します。本文・科目・進捗・学習記録は同じChatGPTアカウントで同期されます。</span>
            </footer>
          </section>
        </div>
      )}

      {pendingDocumentAction && (
        <div className="paste-backdrop switch-backdrop" role="presentation">
          <section
            ref={switchDialogRef}
            className="switch-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="switch-title"
            aria-describedby="switch-description"
          >
            <span className="switch-warning" aria-hidden="true"><AlertTriangle size={23} /></span>
            <div>
              <span className="dialog-kicker">未保存の文書</span>
              <h2 id="switch-title">この内容をどうしますか？</h2>
              <p id="switch-description">このまま切り替えると、現在のMarkdownはこの画面から失われます。</p>
            </div>
            <div className="switch-actions">
              <button ref={switchInitialFocusRef} className="dialog-secondary" onClick={cancelDocumentAction}>キャンセル</button>
              <button className="dialog-secondary danger" onClick={discardAndContinue}>保存せず切り替え</button>
              <button className="dialog-primary" onClick={() => void saveAndContinue()} disabled={cloudSaving}>
                {cloudSaving ? <Loader2 className="spin" size={16} /> : <CloudUpload size={16} />}
                クラウド保存して切り替え
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
