'use client';

import React, { useState, useRef, useEffect } from 'react';
import { X, FileText, BookOpen, Globe, AlertTriangle, Check } from 'lucide-react';
import { extractPdfBlocks, ExtractProgress } from '../lib/pdf/extract';
import { saveBook, saveChapteredNovel, createChunksFromBlocks } from '../lib/db';
import { Book, Block, PdfOutlineItem } from '../lib/types';
import { useAuth } from '../context/AuthContext';
import { isAdmin } from '../lib/admin';
import { CircularProgress } from './CircularProgress';
import {
  ChapterSuggestion,
  detectChapters,
  sliceBlocksForChapters,
} from '../lib/chapterDetector';
import { ChapterSplitReview } from './ChapterSplitReview';
import { computeBlocksContentHash } from '../lib/contentHash';

interface AddBookModalProps {
  isOpen: boolean;
  onClose: () => void;
  onBookAdded: (newBook: Book) => void;
  defaultPublic?: boolean;
}

export function AddBookModal({
  isOpen,
  onClose,
  onBookAdded,
  defaultPublic = false,
}: AddBookModalProps) {
  const { user } = useAuth();
  const userIsAdmin = isAdmin(user?.email);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [isPublishPublic, setIsPublishPublic] = useState(defaultPublic);
  const [isProcessing, setIsProcessing] = useState(false);

  useEffect(() => {
    setIsPublishPublic(defaultPublic);
  }, [defaultPublic, isOpen]);
  const [savingMessage, setSavingMessage] = useState<string | null>(null);
  const [progress, setProgress] = useState<ExtractProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<'upload' | 'review'>('upload');
  const [extractedBlocks, setExtractedBlocks] = useState<Block[] | null>(null);
  const [pdfOutline, setPdfOutline] = useState<PdfOutlineItem[]>([]);
  const [contentHash, setContentHash] = useState<string | null>(null);
  const [initialSuggestions, setInitialSuggestions] = useState<ChapterSuggestion[]>([]);
  const [duplicateWarning, setDuplicateWarning] = useState<{
    existingTitle: string;
    onConfirm: () => void;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const selected = e.target.files?.[0];
    if (selected) {
      if (!selected.name.toLowerCase().endsWith('.pdf') && selected.type !== 'application/pdf') {
        setError('Please select a valid PDF file.');
        return;
      }
      setFile(selected);
      const defaultTitle = selected.name.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ');
      setTitle(defaultTitle);
    }
  };

  const handleStartExtraction = async () => {
    if (!file || !title.trim()) return;

    setIsProcessing(true);
    setError(null);
    setProgress({ current: 0, total: 100, stage: 'loading' });

    try {
      const arrayBuffer = await file.arrayBuffer();
      const { blocks, outline } = await extractPdfBlocks(arrayBuffer, {
        onProgress: (p) => setProgress(p),
      });

      if (!blocks || blocks.length === 0) {
        throw new Error('No readable text content found in this PDF.');
      }

      const suggestions = detectChapters(blocks, { pdfOutline: outline });
      const hash = await computeBlocksContentHash(blocks);

      setContentHash(hash);
      setExtractedBlocks(blocks);
      setPdfOutline(outline || []);
      setInitialSuggestions(suggestions);
      setIsProcessing(false);
      setStep('review');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      setIsProcessing(false);
    }
  };

  const checkDuplicateStatus = async (hash: string) => {
    try {
      const res = await fetch('/api/books/check-duplicate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contentHash: hash, title: title.trim() }),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch {}
    return {
      isDuplicateForUser: false,
      hasGlobalContent: false,
      contentSourceId: null,
      existingTitle: null,
    };
  };

  const executeSaveSingle = async (
    blocksToUse: Block[],
    hash: string,
    contentSourceId?: string | null
  ) => {
    setDuplicateWarning(null);
    setIsProcessing(true);
    setSavingMessage('Saving single continuous novel...');
    setError(null);

    try {
      const bookId = 'book_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);
      const chunks = createChunksFromBlocks(bookId, blocksToUse);

      const newBook: Book = {
        id: bookId,
        title: title.trim(),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        blockCount: blocksToUse.length,
        chunkCount: chunks.length,
        isPublic: userIsAdmin && isPublishPublic,
        contentSourceId: contentSourceId || null,
        contentHash: hash,
        startBlockIndex: 0,
        endBlockIndex: blocksToUse.length,
      };

      await saveBook(newBook, chunks);
      onBookAdded(newBook);
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      setIsProcessing(false);
      setSavingMessage(null);
    }
  };

  const handleConfirmSingle = async (updatedBlocks?: Block[]) => {
    const blocksToUse = updatedBlocks || extractedBlocks;
    if (!blocksToUse || !title.trim()) return;

    setIsProcessing(true);
    setError(null);

    try {
      const hash = contentHash || (await computeBlocksContentHash(blocksToUse));
      const dup = await checkDuplicateStatus(hash);
      setIsProcessing(false);

      if (dup.isDuplicateForUser) {
        setDuplicateWarning({
          existingTitle: dup.existingTitle || title.trim(),
          onConfirm: () => executeSaveSingle(blocksToUse, hash, dup.contentSourceId),
        });
        return;
      }

      await executeSaveSingle(blocksToUse, hash, dup.contentSourceId);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      setIsProcessing(false);
    }
  };

  const executeSaveSplit = async (
    finalSuggestions: ChapterSuggestion[],
    blocksToUse: Block[],
    hash: string,
    contentSourceId?: string | null
  ) => {
    setDuplicateWarning(null);
    setIsProcessing(true);
    setSavingMessage(`Saving novel and ${finalSuggestions.length} chapters...`);
    setError(null);

    try {
      const sliced = sliceBlocksForChapters(blocksToUse, finalSuggestions);
      const chapterInputs = sliced.map((s) => ({
        title: s.chapter.title,
        blocks: s.blocks,
        startBlockIndex: s.chapter.startBlockIndex,
        endBlockIndex: s.chapter.endBlockIndex,
      }));

      const { parent } = await saveChapteredNovel(
        title.trim(),
        chapterInputs,
        {
          isPublic: userIsAdmin && isPublishPublic,
          contentSourceId: contentSourceId || null,
          contentHash: hash,
          masterBlocks: blocksToUse,
        }
      );
      onBookAdded(parent);
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      setIsProcessing(false);
      setSavingMessage(null);
    }
  };

  const handleConfirmSplit = async (
    finalSuggestions: ChapterSuggestion[],
    updatedBlocks?: Block[]
  ) => {
    const blocksToUse = updatedBlocks || extractedBlocks;
    if (!blocksToUse || !title.trim()) return;

    setIsProcessing(true);
    setError(null);

    try {
      const hash = contentHash || (await computeBlocksContentHash(blocksToUse));
      const dup = await checkDuplicateStatus(hash);
      setIsProcessing(false);

      if (dup.isDuplicateForUser) {
        setDuplicateWarning({
          existingTitle: dup.existingTitle || title.trim(),
          onConfirm: () => executeSaveSplit(finalSuggestions, blocksToUse, hash, dup.contentSourceId),
        });
        return;
      }

      await executeSaveSplit(finalSuggestions, blocksToUse, hash, dup.contentSourceId);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      setIsProcessing(false);
    }
  };

  const calculatePercent = () => {
    if (!progress || progress.total === 0) return 0;
    if (progress.stage === 'loading') return 5;
    if (progress.stage === 'reflowing') return 95;
    return Math.min(90, Math.round((progress.current / progress.total) * 90));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
      <div
        className={`w-full ${step === 'review' ? 'max-w-4xl max-h-[92vh]' : 'max-w-xl'} rounded-2xl p-5 sm:p-6 shadow-2xl transition-all flex flex-col`}
        style={{
          backgroundColor: 'var(--sb-bg)',
          color: 'var(--sb-text)',
          border: '1px solid rgba(128, 128, 128, 0.2)',
        }}
      >
        <div className="flex items-center justify-between pb-3 sm:pb-4 border-b border-black/10 dark:border-white/10 shrink-0">
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold tracking-tight">
              {step === 'upload' ? 'Add New Book' : 'Organize Novel Chapters'}
            </h2>
            {step === 'review' && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 font-mono">
                Step 2 of 2
              </span>
            )}
          </div>
          {!isProcessing && (
            <button
              onClick={onClose}
              className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1 rounded cursor-pointer"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        <div className={`py-3 sm:py-4 space-y-4 ${step === 'review' ? 'flex-1 min-h-0 flex flex-col' : ''} overflow-y-auto`}>
          {error && (
            <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-sm leading-relaxed">
              <div className="font-semibold mb-1">Import Error</div>
              {error}
            </div>
          )}

          {isProcessing ? (
            /* Progress view */
            <div className="py-6 text-center space-y-4">
              <CircularProgress
                progress={calculatePercent()}
                size={72}
                strokeWidth={5}
                label={
                  savingMessage
                    ? savingMessage
                    : progress?.stage === 'loading'
                    ? 'Opening PDF document...'
                    : progress?.stage === 'extracting'
                    ? `Extracting page ${progress.current} of ${progress.total}...`
                    : 'Reflowing text into clean blocks...'
                }
                sublabel="PDF is parsed in memory and immediately discarded. No heavy files are uploaded."
              />

              <div className="w-full bg-black/10 dark:bg-white/10 rounded-full h-2.5 overflow-hidden mt-3">
                <div
                  className="bg-blue-600 h-full rounded-full transition-all duration-200"
                  style={{ width: `${savingMessage ? 100 : calculatePercent()}%` }}
                />
              </div>
            </div>
          ) : step === 'upload' ? (
            <>
              {/* File selection */}
              <div>
                <label className="block text-sm font-medium mb-1.5 opacity-80">
                  Select PDF Novel
                </label>
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="border-2 border-dashed border-gray-300 dark:border-gray-700 rounded-xl p-6 text-center cursor-pointer hover:border-blue-500 hover:bg-black/5 dark:hover:bg-white/5 transition"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  {file ? (
                    <div>
                      <FileText className="w-8 h-8 mx-auto mb-1 text-blue-500" />
                      <div className="font-medium text-sm truncate max-w-sm mx-auto">
                        {file.name}
                      </div>
                      <div className="text-xs opacity-60 mt-0.5">
                        {(file.size / (1024 * 1024)).toFixed(2)} MB • Click to change
                      </div>
                    </div>
                  ) : (
                    <div>
                      <BookOpen className="w-8 h-8 mx-auto mb-1 text-blue-500/70" />
                      <div className="font-medium text-sm">
                        Click or drag a PDF novel here
                      </div>
                      <div className="text-xs opacity-60 mt-1">
                        Text will be extracted and reflowed. You can split into chapters next.
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Title Input */}
              {file && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium mb-1.5 opacity-80">
                      Book Title
                    </label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g. War and Peace"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 transition"
                    />
                  </div>

                  {/* Public Library Toggle (Visible to Admin: shashankpulluri1@gmail.com) */}
                  {userIsAdmin && (
                    <div className="p-3.5 rounded-xl border border-blue-500/30 bg-blue-500/5 space-y-1.5">
                      <label className="flex items-center gap-2.5 cursor-pointer font-semibold text-xs text-blue-600 dark:text-blue-400">
                        <input
                          type="checkbox"
                          checked={isPublishPublic}
                          onChange={(e) => setIsPublishPublic(e.target.checked)}
                          className="rounded text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer"
                        />
                        <Globe className="w-4 h-4" />
                        <span>Publish to Public Library (All users can read)</span>
                      </label>
                      <p className="text-[11px] opacity-70 pl-6 leading-relaxed">
                        As the curator (shashankpulluri1@gmail.com), publishing makes this book visible to every reader in the Public Library. Each user tracks their own independent progress.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            /* Review and split step */
            extractedBlocks && (
              <ChapterSplitReview
                blocks={extractedBlocks}
                initialSuggestions={initialSuggestions}
                pdfOutline={pdfOutline}
                onConfirmSingle={handleConfirmSingle}
                onConfirmSplit={handleConfirmSplit}
                onBack={() => setStep('upload')}
              />
            )
          )}
        </div>

        {/* Modal actions for Step 1 */}
        {!isProcessing && step === 'upload' && (
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-black/10 dark:border-white/10">
            <button
              onClick={onClose}
              className="px-4 py-2 text-sm rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition"
            >
              Cancel
            </button>
            <button
              onClick={handleStartExtraction}
              disabled={!file || !title.trim()}
              className="px-5 py-2 text-sm font-semibold rounded-xl text-white transition disabled:opacity-40 disabled:cursor-not-allowed shadow"
              style={{ backgroundColor: 'var(--sb-accent, #2563eb)' }}
            >
              Continue to Chapters →
            </button>
          </div>
        )}
      </div>

      {/* Duplicate Re-upload Warning Modal */}
      {duplicateWarning && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-fade-in">
          <div
            className="w-full max-w-md rounded-2xl border p-5 sm:p-6 shadow-2xl space-y-4 animate-scale-in"
            style={{
              backgroundColor: 'var(--sb-bg, #000000)',
              color: 'var(--sb-text, #ffffff)',
              borderColor: 'rgba(128,128,128,0.25)',
            }}
          >
            <div className="flex items-center gap-3 text-amber-500">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-amber-500" />
              </div>
              <div>
                <h3 className="text-base font-bold leading-tight">Duplicate Book Detected</h3>
                <p className="text-xs opacity-70">Already present in your library</p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs leading-relaxed space-y-2">
              <p>
                You have already uploaded this novel as{' '}
                <strong className="font-semibold text-amber-600 dark:text-amber-400">
                  {duplicateWarning.existingTitle}
                </strong>.
              </p>
              <p className="opacity-85">
                Do you want to continue uploading another copy with your current split points and metadata?
                Scrollbound will save your new chapters and split points while reusing the novel content in the background without duplicating database chunks.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setDuplicateWarning(null)}
                className="px-4 py-2 rounded-xl text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5 transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={duplicateWarning.onConfirm}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white transition flex items-center gap-1.5 shadow-sm"
              >
                <Check className="w-3.5 h-3.5" />
                Continue Upload
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
