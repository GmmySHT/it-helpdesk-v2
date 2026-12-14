"use client";

import { useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { FileText, Download, Eye, X, ZoomIn, ZoomOut, ChevronLeft, ChevronRight } from "lucide-react";

pdfjs.GlobalWorkerOptions.workerSrc = `//unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;

type Attachment = {
  id: string;
  file_name: string;
  file_size: number;
  uploaded_at: string;
};

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function PdfAttachmentCard({ attachment, fileUrl, token, canDelete, onDelete }: { attachment: Attachment; fileUrl: string; token?: string; canDelete?: boolean; onDelete?: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  async function handleDownload() {
    try {
      const res = await fetch(fileUrl, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error("Gagal download");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = attachment.file_name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      window.alert("Gagal mengunduh dokumen.");
    }
  }

  const fileObj = token ? { url: fileUrl, httpHeaders: { Authorization: `Bearer ${token}` } } : fileUrl;

  return (
    <>
      <div className="group relative flex gap-4 rounded-xl border border-[var(--panel-border)] bg-[var(--panel)] p-3 shadow-sm transition hover:shadow-md">
        <div className="relative h-28 w-20 shrink-0 overflow-hidden rounded-lg border border-[var(--panel-border)] bg-white">
          <Document file={fileObj} loading={<div className="flex h-full items-center justify-center text-xs text-[var(--text-muted)]">...</div>} error={<div className="flex h-full items-center justify-center"><FileText className="h-8 w-8 text-red-500" /></div>}>
            <Page pageNumber={1} width={80} renderTextLayer={false} renderAnnotationLayer={false} />
          </Document>
          <button
            onClick={() => setOpen(true)}
            className="absolute inset-0 flex items-center justify-center bg-black/0 text-transparent transition group-hover:bg-black/30 group-hover:text-white"
            aria-label="Lihat dokumen"
          >
            <Eye className="h-5 w-5" />
          </button>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-[var(--foreground)]" title={attachment.file_name}>
                {attachment.file_name}
              </p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                {formatBytes(attachment.file_size)} • {new Date(attachment.uploaded_at).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" })}
              </p>
            </div>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-400">
              <FileText className="h-5 w-5" />
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              onClick={() => setOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90"
            >
              <Eye className="h-3.5 w-3.5" />
              Lihat Dokumen
            </button>
            <button
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--panel-border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition hover:bg-[var(--surface-muted)]"
            >
              <Download className="h-3.5 w-3.5" />
              Download
            </button>
            {canDelete && onDelete && (
              <button
                onClick={() => onDelete(attachment.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-600 transition hover:bg-red-50 dark:border-red-900/50 dark:hover:bg-red-950/30"
              >
                Hapus
              </button>
            )}
          </div>
        </div>
      </div>

      {open && <PdfViewerModal url={fileUrl} fileName={attachment.file_name} token={token} onClose={() => setOpen(false)} />}
    </>
  );
}

function PdfViewerModal({ url, fileName, token, onClose }: { url: string; fileName: string; token?: string; onClose: () => void }) {
  const [numPages, setNumPages] = useState<number>(0);
  const [page, setPage] = useState(1);
  const [scale, setScale] = useState(1.1);
  const fileObj = token ? { url, httpHeaders: { Authorization: `Bearer ${token}` } } : url;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div className="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-[var(--panel)] shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 border-b border-[var(--panel-border)] px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[var(--foreground)]">{fileName}</p>
            <p className="text-xs text-[var(--text-muted)]">PDF Viewer</p>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setScale((s) => Math.max(0.6, s - 0.1))} className="rounded-lg border border-[var(--panel-border)] p-2 hover:bg-[var(--surface-muted)]" aria-label="Zoom out"><ZoomOut className="h-4 w-4" /></button>
            <span className="min-w-[52px] text-center text-xs text-[var(--text-muted)]">{Math.round(scale * 100)}%</span>
            <button onClick={() => setScale((s) => Math.min(2.2, s + 0.1))} className="rounded-lg border border-[var(--panel-border)] p-2 hover:bg-[var(--surface-muted)]" aria-label="Zoom in"><ZoomIn className="h-4 w-4" /></button>
            <a href={url} download={fileName} className="rounded-lg border border-[var(--panel-border)] p-2 hover:bg-[var(--surface-muted)]" aria-label="Download"><Download className="h-4 w-4" /></a>
            <button onClick={onClose} className="rounded-lg border border-[var(--panel-border)] p-2 hover:bg-[var(--surface-muted)]" aria-label="Tutup"><X className="h-4 w-4" /></button>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-[#525659] p-4">
          <div className="mx-auto flex w-fit min-w-full justify-center">
            <Document file={fileObj} onLoadSuccess={({ numPages }) => { setNumPages(numPages); setPage(1); }} loading={<div className="py-20 text-sm text-white">Memuat dokumen...</div>} error={<div className="py-20 text-sm text-white">Gagal memuat PDF.</div>}>
              <Page pageNumber={page} scale={scale} renderTextLayer={false} renderAnnotationLayer={false} className="shadow-lg" />
            </Document>
          </div>
        </div>

        <div className="flex items-center justify-center gap-3 border-t border-[var(--panel-border)] px-4 py-3">
          <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} className="rounded-lg border border-[var(--panel-border)] p-2 disabled:opacity-40 hover:bg-[var(--surface-muted)]"><ChevronLeft className="h-4 w-4" /></button>
          <span className="text-xs text-[var(--text-muted)]">Halaman {page} / {numPages || "…"}</span>
          <button onClick={() => setPage((p) => Math.min(numPages, p + 1))} disabled={page >= numPages} className="rounded-lg border border-[var(--panel-border)] p-2 disabled:opacity-40 hover:bg-[var(--surface-muted)]"><ChevronRight className="h-4 w-4" /></button>
        </div>
      </div>
    </div>
  );
}
