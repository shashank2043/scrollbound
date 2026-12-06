'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Languages,
  X,
  Play,
  Pause,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  BookOpen,
} from 'lucide-react';

interface ChapterSummary {
  chapterId: string;
  chapterIndex: number;
  chapterTitle: string;
  status: string;
  isComplete: boolean;
  totalBlocks: number;
  translatedCount: number;
}

interface NovelJobTask {
  id: string;
  chapterId: string;
  chapterIndex: number;
  status: string;
  totalBlocks: number;
  totalBatches: number;
  completedBatches: number;
  translatedBlocks: number;
  failedBatches: number;
  lastError: string | null;
}

interface NovelJob {
  id: string;
  status: string;
  totalChapters: number;
  completedChapters: number;
  failedChapters: number;
  totalBlocks: number;
  translatedBlocks: number;
  lastError: string | null;
  tasks: NovelJobTask[];
}

interface NovelTranslationModalProps {
  isOpen: boolean;
  onClose: () => void;
  bookId: string;
  bookTitle: string;
  currentChapterId: string;
  currentChapterStatus: string;
  onChapterTranslated: () => void;
}

export function NovelTranslationModal({
  isOpen,
  onClose,
  bookId,
  bookTitle,
  currentChapterId,
  currentChapterStatus,
  onChapterTranslated,
}: NovelTranslationModalProps) {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [confirmNovelOpen, setConfirmNovelOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [totalChapters, setTotalChapters] = useState(0);
  const [totalBlocks, setTotalBlocks] = useState(0);
  const [translatedBlocks, setTranslatedBlocks] = useState(0);
  const [chapters, setChapters] = useState<ChapterSummary[]>([]);
  const [job, setJob] = useState<NovelJob | null>(null);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch(`/api/books/${bookId}/translation/novel`, {
        credentials: 'include',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to load translation status.');
      }
      const data = await res.json();
      setTotalChapters(data.totalChapters ?? data.chapters?.length ?? 0);
      setTotalBlocks(data.totalBlocks ?? 0);
      setTranslatedBlocks(data.translatedBlocks ?? 0);
      setChapters(Array.isArray(data.chapters) ? data.chapters : []);
      setJob(data.job ?? null);
      setError(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load translation status.');
    } finally {
      setLoading(false);
    }
  }, [bookId]);

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    fetchStatus();
  }, [isOpen, fetchStatus]);

  // Poll & nudge worker while a novel job is QUEUED or PROCESSING
  useEffect(() => {
    if (!isOpen || !job) return;
    if (job.status !== 'QUEUED' && job.status !== 'PROCESSING') return;

    const interval = setInterval(async () => {
      try {
        await fetch('/api/translation/worker/tick', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ jobId: job.id }),
        });
      } catch {
        // Ignore transient tick errors
      }
      await fetchStatus();
      onChapterTranslated();
    }, 3500);

    return () => clearInterval(interval);
  }, [isOpen, job, fetchStatus, onChapterTranslated]);

  if (!isOpen) return null;

  const handleNovelAction = async (
    action: 'start' | 'resume' | 'pause' | 'regenerate' | 'retry_chapter',
    chapterId?: string
  ) => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/books/${bookId}/translation/novel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action, ...(chapterId ? { chapterId } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Action failed.');
      }
      setConfirmNovelOpen(false);
      await fetchStatus();
      onChapterTranslated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTranslateCurrentChapter = async (regenerate = false) => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/books/${bookId}/chapters/${currentChapterId}/translation`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ regenerate }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Chapter translation failed.');
      }
      if (data.lastError) {
        setError(data.lastError);
      }
      await fetchStatus();
      onChapterTranslated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Chapter translation failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const completedChaptersCount = chapters.filter((c) => c.isComplete).length;
  const overallPercent =
    totalBlocks > 0 ? Math.min(100, Math.round((translatedBlocks / totalBlocks) * 100)) : 0;
  const activeTask = job?.tasks?.find((t) => t.status === 'PROCESSING') ?? null;
  const totalFailedBatches =
    job?.tasks?.reduce((sum, t) => sum + (t.failedBatches || 0), 0) ?? 0;
  const remainingBlocks = Math.max(0, totalBlocks - translatedBlocks);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Romanized Telugu Translation"
    >
      <div
        className="w-full max-w-xl rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        style={{
          backgroundColor: 'var(--sb-bg, #ffffff)',
          color: 'var(--sb-text, #111827)',
          borderColor: 'rgba(128, 128, 128, 0.25)',
        }}
      >
        {/* Header */}
        <div
          className="px-5 py-4 border-b flex items-center justify-between gap-3"
          style={{ borderColor: 'rgba(128, 128, 128, 0.18)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Languages className="w-5 h-5 shrink-0" style={{ color: 'var(--sb-accent, #2563eb)' }} />
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate">Romanized Telugu Translation</h3>
              <p className="text-[11px] opacity-60 truncate">
                {bookTitle} · Sarvam Mayura (en-IN → te-IN, Roman)
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 transition"
            aria-label="Close translation modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 text-sm">
          {error && (
            <div className="p-3 rounded-xl border border-red-500/30 bg-red-500/10 text-red-500 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Current Chapter Action */}
          <div
            className="p-4 rounded-xl border space-y-3"
            style={{ borderColor: 'rgba(128, 128, 128, 0.2)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider opacity-70">
                Current Chapter
              </span>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/10">
                {currentChapterStatus}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {currentChapterStatus !== 'COMPLETED' ? (
                <button
                  onClick={() => handleTranslateCurrentChapter(false)}
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white transition disabled:opacity-50 cursor-pointer"
                  style={{ backgroundColor: 'var(--sb-accent, #2563eb)' }}
                >
                  {submitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {currentChapterStatus === 'PARTIALLY_TRANSLATED' ||
                    currentChapterStatus === 'FAILED'
                      ? 'Resume Chapter Translation'
                      : 'Translate Chapter (Uses Sarvam Credits)'}
                  </span>
                </button>
              ) : (
                <button
                  onClick={() => handleTranslateCurrentChapter(true)}
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border hover:bg-black/5 dark:hover:bg-white/10 transition disabled:opacity-50 cursor-pointer"
                  style={{ borderColor: 'rgba(128, 128, 128, 0.25)' }}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Regenerate Chapter (Uses Credits)</span>
                </button>
              )}
            </div>
          </div>

          {/* Full Novel Translation Section */}
          <div
            className="p-4 rounded-xl border space-y-3"
            style={{ borderColor: 'rgba(128, 128, 128, 0.2)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 opacity-70" />
                <span className="text-xs font-semibold uppercase tracking-wider opacity-70">
                  Novel Translation
                </span>
              </div>
              {job && (
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/10">
                  {job.status}
                </span>
              )}
            </div>

            {loading ? (
              <div className="flex items-center gap-2 text-xs opacity-60 py-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading novel translation status...</span>
              </div>
            ) : (
              <>
                {/* Progress summary */}
                <div className="space-y-2">
                  <div className="w-full h-2 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full transition-all duration-300"
                      style={{
                        width: `${overallPercent}%`,
                        backgroundColor: 'var(--sb-accent, #2563eb)',
                      }}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono opacity-80">
                    <div>Overall progress: {overallPercent}%</div>
                    <div>
                      Completed chapters: {completedChaptersCount} / {totalChapters}
                    </div>
                    <div>
                      Translated blocks: {translatedBlocks} / {totalBlocks}
                    </div>
                    <div>Failed batches: {totalFailedBatches}</div>
                    {activeTask && (
                      <div className="col-span-2">
                        Current chapter: Chapter {activeTask.chapterIndex + 1} (
                        {activeTask.completedBatches} / {activeTask.totalBatches} batches)
                      </div>
                    )}
                  </div>
                </div>

                {/* Confirmation Prompt */}
                {confirmNovelOpen ? (
                  <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 space-y-2.5 text-xs">
                    <p className="font-semibold">
                      Translate Entire Novel to Romanized Telugu
                    </p>
                    <p className="opacity-80">
                      This will queue {totalChapters} chapter(s) (~{remainingBlocks} remaining
                      blocks) for background translation. This operation consumes Sarvam AI
                      API credits and continues even if you close this page.
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleNovelAction('start')}
                        disabled={submitting}
                        className="px-3 py-1.5 rounded-lg font-semibold text-white cursor-pointer disabled:opacity-50"
                        style={{ backgroundColor: 'var(--sb-accent, #2563eb)' }}
                      >
                        {submitting ? 'Starting...' : 'Confirm & Start'}
                      </button>
                      <button
                        onClick={() => setConfirmNovelOpen(false)}
                        className="px-3 py-1.5 rounded-lg border cursor-pointer"
                        style={{ borderColor: 'rgba(128, 128, 128, 0.3)' }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {!job && remainingBlocks > 0 && (
                      <button
                        onClick={() => setConfirmNovelOpen(true)}
                        disabled={submitting}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                        style={{ backgroundColor: 'var(--sb-accent, #2563eb)' }}
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Translate Entire Novel to Romanized Telugu</span>
                      </button>
                    )}

                    {(job?.status === 'QUEUED' || job?.status === 'PROCESSING') && (
                      <button
                        onClick={() => handleNovelAction('pause')}
                        disabled={submitting}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer disabled:opacity-50"
                        style={{ borderColor: 'rgba(128, 128, 128, 0.3)' }}
                      >
                        <Pause className="w-3.5 h-3.5" />
                        <span>Pause Job</span>
                      </button>
                    )}

                    {(job?.status === 'PAUSED' ||
                      job?.status === 'PARTIALLY_COMPLETED' ||
                      job?.status === 'FAILED') && (
                      <button
                        onClick={() => handleNovelAction('resume')}
                        disabled={submitting}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                        style={{ backgroundColor: 'var(--sb-accent, #2563eb)' }}
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Resume / Retry Failed Batches</span>
                      </button>
                    )}

                    {job?.status === 'COMPLETED' && (
                      <button
                        onClick={() => handleNovelAction('regenerate')}
                        disabled={submitting}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer disabled:opacity-50"
                        style={{ borderColor: 'rgba(128, 128, 128, 0.3)' }}
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Regenerate Entire Novel</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Chapter-by-chapter status list */}
                {chapters.length > 0 && (
                  <div className="pt-2 space-y-1.5 max-h-48 overflow-y-auto">
                    {chapters.map((ch) => {
                      const task = job?.tasks?.find((t) => t.chapterId === ch.chapterId);
                      const isFailed =
                        ch.status === 'FAILED' ||
                        ch.status === 'PARTIALLY_TRANSLATED' ||
                        (task && task.failedBatches > 0);
                      return (
                        <div
                          key={ch.chapterId}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs border"
                          style={{ borderColor: 'rgba(128, 128, 128, 0.14)' }}
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            {ch.isComplete ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            ) : isFailed ? (
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            ) : (
                              <span className="w-2 h-2 rounded-full bg-current opacity-30 shrink-0" />
                            )}
                            <span className="truncate font-medium">
                              {ch.chapterTitle || `Chapter ${ch.chapterIndex + 1}`}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 font-mono text-[11px] opacity-75">
                            <span>
                              {ch.translatedCount}/{ch.totalBlocks}
                            </span>
                            {isFailed && job && (
                              <button
                                onClick={() =>
                                  handleNovelAction('retry_chapter', ch.chapterId)
                                }
                                disabled={submitting}
                                className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-500 hover:bg-amber-500/25 cursor-pointer"
                              >
                                Retry
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
