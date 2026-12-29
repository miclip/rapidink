/**
 * Map strokes between old and new pages using RapidInk anchors
 * This enables preserving handwriting when regenerating templates
 */

import type { Line, DocumentContent } from './types';
import { serializeContent, generateUuid } from './content';

/** Page anchor from RapidInk PDF */
export interface PageAnchor {
  pageIndex: number;
  anchor: string; // e.g., "day-2026-01-15", "week-2026-03", "month-2026-01"
}

/** Mapping result for a single page */
export interface PageMappingResult {
  oldPageUuid: string;
  newPageUuid: string;
  /** Page index in the old PDF */
  oldPageIndex: number;
  /** Page index in the new PDF */
  newPageIndex: number;
  anchor: string;
  hasStrokes: boolean;
}

/** A page the user added on the device, to be carried over to the new document */
export interface AddedPage {
  oldPageUuid: string;
  /** New PDF page to insert it after, or -1 for the start of the document */
  insertAfter: number;
  /** New PDF page shown behind the strokes, or null for a blank page */
  redir: number | null;
}

/**
 * Find the device page for each page of the PDF.
 * Pages added on the device shift the ones after them, so position alone isn't reliable.
 */
function getTemplatePages(content: DocumentContent): Map<number, string> {
  const templatePages = new Map<number, string>();
  content.pages.forEach((uuid, position) => {
    const pdfIndex = content.redirs ? content.redirs[position] : position;
    // Copies of a page share its PDF page: the first is the original
    if (typeof pdfIndex === 'number' && !templatePages.has(pdfIndex)) {
      templatePages.set(pdfIndex, uuid);
    }
  });
  return templatePages;
}

/**
 * Find the pages added on the device and where they belong in the new template.
 * Copies follow the page they show; blank pages follow the closest earlier page that was mapped.
 */
export function findAddedPages(oldContent: DocumentContent, mapping: PageMappingResult[]): AddedPage[] {
  if (!oldContent.redirs) return [];

  const templateUuids = new Set(getTemplatePages(oldContent).values());
  const newIndexByOldIndex = new Map(mapping.map((m) => [m.oldPageIndex, m.newPageIndex]));
  const added: AddedPage[] = [];
  let lastMapped = -1;

  oldContent.pages.forEach((uuid, position) => {
    const pdfIndex = oldContent.redirs![position];
    const newIndex = typeof pdfIndex === 'number' ? newIndexByOldIndex.get(pdfIndex) : undefined;

    if (templateUuids.has(uuid)) {
      if (newIndex !== undefined) lastMapped = newIndex;
    } else if (typeof pdfIndex !== 'number') {
      added.push({ oldPageUuid: uuid, insertAfter: lastMapped, redir: null });
    } else if (newIndex !== undefined) {
      added.push({ oldPageUuid: uuid, insertAfter: newIndex, redir: newIndex });
    }
  });

  return added;
}

/**
 * Build a page mapping between old and new templates based on anchors
 *
 * @param oldAnchors - Anchors from the original template (from PDF)
 * @param newAnchors - Anchors from the new template
 * @param oldContent - Content file from the device document
 * @returns Mapping of old page indices to new page indices
 */
export function buildPageMapping(
  oldAnchors: PageAnchor[],
  newAnchors: PageAnchor[],
  oldContent: DocumentContent
): PageMappingResult[] {
  const results: PageMappingResult[] = [];
  const templatePages = getTemplatePages(oldContent);

  // Create a map of anchor -> new page index
  const newAnchorMap = new Map<string, number>();
  for (const { pageIndex, anchor } of newAnchors) {
    newAnchorMap.set(anchor, pageIndex);
  }

  // Match old pages to new pages by anchor
  for (const { pageIndex: oldIndex, anchor } of oldAnchors) {
    const newIndex = newAnchorMap.get(anchor);
    const oldPageUuid = templatePages.get(oldIndex);
    if (newIndex !== undefined && oldPageUuid !== undefined) {
      results.push({
        oldPageUuid,
        newPageUuid: '', // Will be filled in later
        oldPageIndex: oldIndex,
        newPageIndex: newIndex,
        anchor,
        hasStrokes: false, // Will be determined when processing .rm files
      });
    }
  }

  return results;
}

/**
 * Build index-based page mapping when no anchors are available
 * Maps page N to page N (1:1 mapping up to the smaller page count)
 */
export function buildIndexBasedMapping(
  oldContent: DocumentContent,
  newPageCount: number
): PageMappingResult[] {
  const results: PageMappingResult[] = [];

  for (const [i, oldPageUuid] of getTemplatePages(oldContent)) {
    if (i < newPageCount) {
      results.push({
        oldPageUuid,
        newPageUuid: '', // Will be filled in by mapStrokes
        oldPageIndex: i,
        newPageIndex: i,
        anchor: `index-${i}`,
        hasStrokes: false,
      });
    }
  }

  return results;
}

/** A .rm file has content if it's larger than just the header (44 bytes) */
function hasStrokes(rmData: Uint8Array): boolean {
  return rmData.length > 50;
}

/**
 * Map strokes from old .rm files to new pages
 *
 * @param oldPages - Map of page UUID -> .rm file data
 * @param mapping - Page mapping results
 * @param newPageCount - Total pages in new template
 * @param addedPages - Pages added on the device to insert between the template pages
 * @returns Map of new page UUID -> .rm file data
 */
export function mapStrokes(
  oldPages: Map<string, Uint8Array>,
  mapping: PageMappingResult[],
  newPageCount: number,
  addedPages: AddedPage[] = []
): { newPages: Map<string, Uint8Array>; newContent: DocumentContent } {
  const newPages = new Map<string, Uint8Array>();

  // Generate new page UUIDs
  const newPageUuids: string[] = [];
  for (let i = 0; i < newPageCount; i++) {
    newPageUuids.push(generateUuid());
  }

  // Update mapping with new UUIDs
  for (const result of mapping) {
    result.newPageUuid = newPageUuids[result.newPageIndex];
  }

  // Process each mapped page
  let foundRm = 0;
  let withStrokes = 0;
  for (const result of mapping) {
    const oldRmData = oldPages.get(result.oldPageUuid);
    if (!oldRmData) continue;
    foundRm++;

    // Copy the .rm file directly - no need to parse/rewrite since we're not transforming strokes
    result.hasStrokes = hasStrokes(oldRmData);

    if (result.hasStrokes) {
      withStrokes++;
      // Copy raw bytes to new page UUID
      newPages.set(result.newPageUuid, oldRmData);
    }
  }
  console.log(`[MAPSTROKES] oldPages has ${oldPages.size} entries, found ${foundRm} matching, ${withStrokes} with strokes`);

  // Debug: show which pages have strokes and where they're mapped
  const strokeMappings = mapping.filter(m => m.hasStrokes).slice(0, 10);
  console.log(`[MAPSTROKES] Sample stroke mappings (old->new):`, strokeMappings.map(m => `${m.oldPageIndex}:${m.anchor}->${m.newPageIndex}`));

  // Lay out the new document, with added pages after the template page they belong to
  const addedByPosition = new Map<number, AddedPage[]>();
  for (const page of addedPages) {
    addedByPosition.set(page.insertAfter, [...(addedByPosition.get(page.insertAfter) ?? []), page]);
  }
  const pages: string[] = [];
  const redirs: (number | null)[] = [];
  for (let i = -1; i < newPageCount; i++) {
    if (i >= 0) {
      pages.push(newPageUuids[i]);
      redirs.push(i);
    }
    for (const page of addedByPosition.get(i) ?? []) {
      const uuid = generateUuid();
      pages.push(uuid);
      redirs.push(page.redir);
      const rmData = oldPages.get(page.oldPageUuid);
      if (rmData && hasStrokes(rmData)) newPages.set(uuid, rmData);
    }
  }

  // Create new content structure
  const newContent: DocumentContent = {
    fileType: 'pdf',
    formatVersion: 2,
    originalPageCount: newPageCount,
    pageCount: pages.length,
    pages,
    redirs,
    orientation: 'portrait',
  };

  return { newPages, newContent };
}

/**
 * Create a coordinate transform for mapping strokes to different page dimensions
 * Used when the template page size changes
 */
export interface CoordinateTransform {
  scaleX: number;
  scaleY: number;
  offsetX: number;
  offsetY: number;
}

/**
 * Calculate transform between old and new page dimensions
 */
export function calculateTransform(
  oldWidth: number,
  oldHeight: number,
  newWidth: number,
  newHeight: number
): CoordinateTransform {
  return {
    scaleX: newWidth / oldWidth,
    scaleY: newHeight / oldHeight,
    offsetX: 0,
    offsetY: 0,
  };
}

/**
 * Apply coordinate transform to strokes
 */
export function transformStrokes(lines: Line[], transform: CoordinateTransform): Line[] {
  return lines.map((line) => ({
    ...line,
    points: line.points.map((point) => ({
      ...point,
      x: point.x * transform.scaleX + transform.offsetX,
      y: point.y * transform.scaleY + transform.offsetY,
      width: Math.round(point.width * Math.min(transform.scaleX, transform.scaleY)),
    })),
  }));
}

/**
 * Full document migration - takes old device files and new template,
 * produces new device files with strokes preserved
 */
export interface MigrationInput {
  /** Content from old .content file */
  oldContent: DocumentContent;
  /** Map of page UUID -> .rm file bytes from old document */
  oldRmFiles: Map<string, Uint8Array>;
  /** Page anchors extracted from old PDF */
  oldAnchors: PageAnchor[];
  /** Page anchors from new template */
  newAnchors: PageAnchor[];
  /** Total pages in new template */
  newPageCount: number;
  /** New PDF bytes */
  newPdf: Uint8Array;
  /** Document name */
  visibleName: string;
}

export interface MigrationOutput {
  /** New .content JSON */
  content: string;
  /** New .metadata JSON */
  metadata: string;
  /** Map of page UUID -> .rm file bytes */
  rmFiles: Map<string, Uint8Array>;
  /** New PDF bytes */
  pdf: Uint8Array;
  /** Summary of what was migrated */
  summary: {
    totalOldPages: number;
    totalNewPages: number;
    mappedPages: number;
    /** Template pages with handwriting that were carried over */
    pagesWithStrokes: number;
    /** Pages added on the device that were carried over */
    addedPages: number;
    addedPagesWithStrokes: number;
    /** Pages with handwriting that have no matching page in the new template */
    unmatchedPagesWithStrokes: number;
  };
}

/**
 * Perform full document migration
 */
export function migrateDocument(input: MigrationInput): MigrationOutput {
  let mapping: PageMappingResult[];

  console.log(`[MIGRATE] oldAnchors: ${input.oldAnchors.length}, newAnchors: ${input.newAnchors.length}`);
  console.log(`[MIGRATE] oldRmFiles: ${input.oldRmFiles.size}, oldContent.pages: ${input.oldContent.pages.length}`);

  // Debug: show first few anchor mappings
  console.log(`[MIGRATE] Sample old anchors:`, input.oldAnchors.slice(0, 5).map(a => `${a.pageIndex}:${a.anchor}`));
  console.log(`[MIGRATE] Sample new anchors:`, input.newAnchors.slice(0, 5).map(a => `${a.pageIndex}:${a.anchor}`));

  // Try anchor-based mapping first
  if (input.oldAnchors.length > 0 && input.newAnchors.length > 0) {
    mapping = buildPageMapping(input.oldAnchors, input.newAnchors, input.oldContent);
    console.log(`[MIGRATE] Anchor-based mapping: ${mapping.length} pages mapped`);
  } else {
    // Fallback to index-based mapping when no anchors exist
    console.log('No anchors found, using index-based page mapping');
    mapping = buildIndexBasedMapping(input.oldContent, input.newPageCount);
    console.log(`[MIGRATE] Index-based mapping: ${mapping.length} pages mapped`);
  }

  const addedPages = findAddedPages(input.oldContent, mapping);

  // Map strokes to new pages
  const { newPages, newContent } = mapStrokes(
    input.oldRmFiles,
    mapping,
    input.newPageCount,
    addedPages
  );

  // Create metadata
  const now = new Date().toISOString();
  const metadata = {
    deleted: false,
    lastModified: now,
    lastOpened: now,
    lastOpenedPage: 0,
    metadatamodified: false,
    modified: true,
    parent: '',
    pinned: false,
    synced: false,
    type: 'DocumentType',
    version: 1,
    visibleName: input.visibleName,
  };

  // Calculate summary
  const pagesWithStrokes = mapping.filter((m) => m.hasStrokes).length;
  const pageHasStrokes = (uuid: string) => {
    const rmData = input.oldRmFiles.get(uuid);
    return rmData !== undefined && hasStrokes(rmData);
  };
  const addedPagesWithStrokes = addedPages.filter((p) => pageHasStrokes(p.oldPageUuid)).length;
  const oldPagesWithStrokes = input.oldContent.pages.filter(pageHasStrokes).length;

  return {
    content: serializeContent(newContent),
    metadata: JSON.stringify(metadata, null, 2),
    rmFiles: newPages,
    pdf: input.newPdf,
    summary: {
      totalOldPages: input.oldContent.pageCount,
      totalNewPages: input.newPageCount,
      mappedPages: mapping.length,
      pagesWithStrokes,
      addedPages: addedPages.length,
      addedPagesWithStrokes,
      unmatchedPagesWithStrokes: oldPagesWithStrokes - pagesWithStrokes - addedPagesWithStrokes,
    },
  };
}
