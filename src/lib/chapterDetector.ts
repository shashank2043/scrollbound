import { Block, PdfOutlineItem } from './types';

export interface ChapterSuggestion {
  id: string;
  title: string;
  startBlockIndex: number;
  endBlockIndex: number; // exclusive
  previewSnippet: string;
}

export interface ChapterDetectionOptions {
  keyword?: string;
  minBlocksPerChapter?: number;
  pdfOutline?: PdfOutlineItem[];
  mode?: 'auto' | 'outline' | 'keyword';
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Standard regex for recognizing novel chapter headings:
 * Matches "Chapter 1", "Chapter 1408: Title", "CH. 2", "Prologue", "Epilogue", "Volume 1", "Part 2", etc.
 */
const DEFAULT_CHAPTER_REGEX =
  /^\s*(?:chapter|ch\.?|epilogue|prologue|act|volume|part|section)\b(?:\s*[:.\-–—]?\s*(?:\d+|[ivxcdlm]+|\b))?(?:\s*[:.\-–—]\s*.*|\s+.*)?$/i;

/**
 * Clean up heading text to form a crisp chapter title.
 */
function formatChapterTitle(rawText: string, fallbackIndex: number): string {
  const trimmed = rawText.trim().replace(/\s+/g, ' ');
  if (!trimmed) {
    return `Chapter ${fallbackIndex + 1}`;
  }
  // Truncate overly long text if it somehow matched
  if (trimmed.length > 80) {
    return trimmed.slice(0, 77) + '...';
  }
  return trimmed;
}

/**
 * Automatically inspects extracted blocks and detects chapter boundary suggestions.
 * Suggestions are NOT final and can be freely adjusted by the user.
 */
export function detectChapters(
  blocks: Block[],
  options: ChapterDetectionOptions = {}
): ChapterSuggestion[] {
  if (!blocks || blocks.length === 0) return [];

  const { keyword, minBlocksPerChapter = 1, pdfOutline, mode = 'auto' } = options;
  const userKeyword = keyword?.trim();

  // 1. If PDF Document Outline is selected (or auto mode without explicit keyword), use outline metadata
  const shouldUseOutline =
    mode === 'outline' || (mode === 'auto' && !userKeyword && pdfOutline && pdfOutline.length > 0);

  if (shouldUseOutline && pdfOutline && pdfOutline.length > 0) {
    const outlineStarts: { blockIndex: number; title: string }[] = [];

    for (const item of pdfOutline) {
      const cleanTitle = item.title.trim();
      const normTitle = cleanTitle.toLowerCase();

      let targetIndex = -1;

      // Strategy A: Find block on this exact page (or page + 1 for blank divider pages)
      if (item.pageNumber) {
        for (const p of [item.pageNumber, item.pageNumber + 1]) {
          // A1: Match title on page p
          for (let i = 0; i < blocks.length; i++) {
            const b = blocks[i];
            if (b.pageNumber === p) {
              const bText = b.text.toLowerCase().trim();
              if (
                bText === normTitle ||
                bText.startsWith(normTitle) ||
                (normTitle.length >= 6 && bText.includes(normTitle))
              ) {
                targetIndex = i;
                break;
              }
            }
          }
          if (targetIndex !== -1) break;

          // A2: Fallback to first block on page p
          for (let i = 0; i < blocks.length; i++) {
            if (blocks[i].pageNumber === p) {
              targetIndex = i;
              break;
            }
          }
          if (targetIndex !== -1) break;
        }
      }

      // Strategy B: Text match anywhere in body (excluding preliminary TOC / front matter pages <= 5)
      if (targetIndex === -1) {
        for (let i = 0; i < blocks.length; i++) {
          const b = blocks[i];
          if (b.pageNumber && b.pageNumber <= 5) continue; // Skip TOC pages
          const bText = b.text.toLowerCase().trim();
          if (
            (b.type === 'heading' || bText.length <= 80) &&
            (bText === normTitle || bText.startsWith(normTitle))
          ) {
            targetIndex = i;
            break;
          }
        }
      }

      if (targetIndex !== -1 && !outlineStarts.some((s) => s.blockIndex === targetIndex)) {
        outlineStarts.push({
          blockIndex: targetIndex,
          title: cleanTitle,
        });
      }
    }

    if (outlineStarts.length > 0) {
      outlineStarts.sort((a, b) => a.blockIndex - b.blockIndex);

      const suggestions: ChapterSuggestion[] = [];

      // If first outline item starts after block 0, add front matter
      if (outlineStarts[0].blockIndex > 0) {
        suggestions.push({
          id: 'chap_front_matter',
          title: 'Prologue / Front Matter',
          startBlockIndex: 0,
          endBlockIndex: outlineStarts[0].blockIndex,
          previewSnippet: blocks[0]?.text.slice(0, 100) || '',
        });
      }

      for (let idx = 0; idx < outlineStarts.length; idx++) {
        const item = outlineStarts[idx];
        const nextStart =
          idx + 1 < outlineStarts.length
            ? outlineStarts[idx + 1].blockIndex
            : blocks.length;

        suggestions.push({
          id: `chap_outline_${idx + 1}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          title: item.title,
          startBlockIndex: item.blockIndex,
          endBlockIndex: nextStart,
          previewSnippet: blocks[item.blockIndex]?.text.slice(0, 100) || '',
        });
      }

      return recalculateBoundaries(suggestions, blocks.length);
    }

    // If user explicitly chose outline mode and no entries matched, return single Full Novel
    if (mode === 'outline') {
      return [
        {
          id: 'chap_full_novel',
          title: 'Full Novel',
          startBlockIndex: 0,
          endBlockIndex: blocks.length,
          previewSnippet: blocks[0]?.text.slice(0, 100) || '',
        },
      ];
    }
  }

  // Build custom regex if keyword is supplied
  let customRegex: RegExp | null = null;
  if (userKeyword) {
    // If user provided a specific chapter string like "Chapter 1408", extract base prefix like "Chapter"
    const prefixMatch = userKeyword.match(/^([a-zA-Z]+)/);
    const escaped = escapeRegExp(userKeyword);
    if (prefixMatch && prefixMatch[1].length >= 2) {
      const escapedPrefix = escapeRegExp(prefixMatch[1]);
      customRegex = new RegExp(
        `^\\s*(?:${escaped}|${escapedPrefix}\\s*\\d+|${escapedPrefix}\\b)`,
        'i'
      );
    } else {
      customRegex = new RegExp(`^\\s*${escaped}\\b`, 'i');
    }
  }

  const detectedStarts: { blockIndex: number; title: string }[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const text = block.text.trim();
    if (!text) continue;

    // Headings are prime candidates; paragraphs under 120 chars can also be chapter titles
    const isCandidateLength = block.type === 'heading' || text.length <= 120;
    if (!isCandidateLength) continue;

    let matched = false;
    if (customRegex && customRegex.test(text)) {
      matched = true;
    } else if (!customRegex && DEFAULT_CHAPTER_REGEX.test(text)) {
      matched = true;
    }

    if (matched) {
      // Ensure distance from previous detected breakpoint if minBlocksPerChapter > 1
      const lastIndex =
        detectedStarts.length > 0
          ? detectedStarts[detectedStarts.length - 1].blockIndex
          : -Infinity;

      if (i - lastIndex >= minBlocksPerChapter) {
        detectedStarts.push({
          blockIndex: i,
          title: formatChapterTitle(text, detectedStarts.length),
        });
      }
    }
  }

  // If no chapters detected, return single suggestion containing all blocks
  if (detectedStarts.length === 0) {
    return [
      {
        id: 'chap_1',
        title: 'Full Novel',
        startBlockIndex: 0,
        endBlockIndex: blocks.length,
        previewSnippet: blocks[0]?.text.slice(0, 100) || '',
      },
    ];
  }

  // If first detected chapter doesn't start at block 0, add a Prologue/Introduction
  // If only 1 leading block exists (e.g. novel title/cover line), merge into Chapter 1
  const suggestions: ChapterSuggestion[] = [];
  if (detectedStarts[0].blockIndex > 1) {
    suggestions.push({
      id: 'chap_0',
      title: 'Prologue / Opening',
      startBlockIndex: 0,
      endBlockIndex: detectedStarts[0].blockIndex,
      previewSnippet: blocks[0]?.text.slice(0, 100) || '',
    });
  } else if (detectedStarts[0].blockIndex === 1) {
    detectedStarts[0].blockIndex = 0;
  }

  // Construct suggestions with endBlockIndex
  for (let idx = 0; idx < detectedStarts.length; idx++) {
    const item = detectedStarts[idx];
    const nextStart =
      idx + 1 < detectedStarts.length
        ? detectedStarts[idx + 1].blockIndex
        : blocks.length;

    suggestions.push({
      id: `chap_${idx + 1}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      title: item.title,
      startBlockIndex: item.blockIndex,
      endBlockIndex: nextStart,
      previewSnippet: blocks[item.blockIndex]?.text.slice(0, 100) || '',
    });
  }

  return recalculateBoundaries(suggestions, blocks.length);
}

/**
 * Re-validates and recalculates chapter endBlockIndex boundaries in ascending order.
 */
export function recalculateBoundaries(
  suggestions: ChapterSuggestion[],
  totalBlocks: number
): ChapterSuggestion[] {
  if (suggestions.length === 0) return [];

  // Sort by startBlockIndex
  const sorted = [...suggestions].sort(
    (a, b) => a.startBlockIndex - b.startBlockIndex
  );

  // Force first chapter to start at 0
  sorted[0].startBlockIndex = 0;

  for (let i = 0; i < sorted.length; i++) {
    const current = sorted[i];
    const nextStart =
      i + 1 < sorted.length ? sorted[i + 1].startBlockIndex : totalBlocks;

    current.endBlockIndex = Math.max(current.startBlockIndex + 1, nextStart);
  }

  // Last chapter must end at totalBlocks
  sorted[sorted.length - 1].endBlockIndex = totalBlocks;

  return sorted;
}

/**
 * Slices blocks array into chapter chunks based on user-approved suggestions.
 */
export function sliceBlocksForChapters(
  blocks: Block[],
  suggestions: ChapterSuggestion[]
): { chapter: ChapterSuggestion; blocks: Block[] }[] {
  const normalized = recalculateBoundaries(suggestions, blocks.length);

  return normalized.map((chap) => {
    const chapterBlocks = blocks
      .slice(chap.startBlockIndex, chap.endBlockIndex)
      .map((b, relativeIdx) => ({
        ...b,
        id: relativeIdx, // Normalize IDs within the chapter starting from 0
      }));

    return {
      chapter: chap,
      blocks: chapterBlocks,
    };
  });
}

export interface SplitBlockResult {
  blocks: Block[];
  suggestions: ChapterSuggestion[];
  newBlockIndex: number;
}

/**
 * Splits a single block into two distinct blocks (e.g. when text contains the end of one chapter
 * and the heading/start of the next chapter).
 * Re-indexes all block IDs sequentially, shifts subsequent chapter breakpoints by +1,
 * and optionally creates a chapter breakpoint at the newly created second block.
 */
export function splitBlockIntoTwo(
  blocks: Block[],
  blockIndex: number,
  partA: string,
  partB: string,
  suggestions: ChapterSuggestion[],
  setBreakpointOnSecondPart: boolean = true,
  secondPartTitle?: string
): SplitBlockResult {
  if (blockIndex < 0 || blockIndex >= blocks.length) {
    throw new Error('Invalid block index');
  }

  const trimmedA = partA.trim();
  const trimmedB = partB.trim();
  if (!trimmedA || !trimmedB) {
    throw new Error('Both split parts must contain non-empty text');
  }

  const targetBlock = blocks[blockIndex];
  const isPartBHeading = /^\s*(?:chapter|ch\.?|epilogue|prologue|act|volume|part|section)\b/i.test(trimmedB);

  const blockA: Block = {
    ...targetBlock,
    text: trimmedA,
  };

  const blockB: Block = {
    id: blockIndex + 1,
    type: isPartBHeading ? 'heading' : 'paragraph',
    text: trimmedB,
  };

  // Build new blocks array with blockA and blockB inserted
  const newBlocks: Block[] = [
    ...blocks.slice(0, blockIndex),
    blockA,
    blockB,
    ...blocks.slice(blockIndex + 1),
  ].map((b, idx) => ({ ...b, id: idx }));

  // Shift existing chapter suggestions that start after blockIndex
  const updatedSuggestions = suggestions.map((s) => {
    if (s.startBlockIndex > blockIndex) {
      return { ...s, startBlockIndex: s.startBlockIndex + 1 };
    }
    return s;
  });

  // If requested, add a new chapter breakpoint on blockB (index blockIndex + 1)
  if (setBreakpointOnSecondPart) {
    let title = secondPartTitle?.trim();
    if (!title) {
      if (isPartBHeading) {
        title = trimmedB.length > 70 ? trimmedB.slice(0, 67) + '...' : trimmedB;
      } else {
        title = `Chapter ${updatedSuggestions.length + 1}`;
      }
    }

    const newSuggestion: ChapterSuggestion = {
      id: `chap_split_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      title,
      startBlockIndex: blockIndex + 1,
      endBlockIndex: newBlocks.length,
      previewSnippet: trimmedB.slice(0, 100),
    };
    updatedSuggestions.push(newSuggestion);
  }

  return {
    blocks: newBlocks,
    suggestions: recalculateBoundaries(updatedSuggestions, newBlocks.length),
    newBlockIndex: blockIndex + 1,
  };
}
