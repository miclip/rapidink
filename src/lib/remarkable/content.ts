/**
 * Handle .content and .metadata JSON files from reMarkable documents
 */

import type { DocumentMetadata, DocumentContent, RemarkableDocument } from './types';

/**
 * Parse a .metadata file
 */
export function parseMetadata(json: string): DocumentMetadata {
  const data = JSON.parse(json);
  return {
    deleted: data.deleted ?? false,
    lastModified: data.lastModified ?? '',
    lastOpened: data.lastOpened ?? '',
    lastOpenedPage: data.lastOpenedPage ?? 0,
    metadatamodified: data.metadatamodified ?? false,
    modified: data.modified ?? false,
    parent: data.parent ?? '',
    pinned: data.pinned ?? false,
    synced: data.synced ?? false,
    type: data.type ?? 'DocumentType',
    version: data.version ?? 1,
    visibleName: data.visibleName ?? 'Untitled',
  };
}

/**
 * Serialize a .metadata file
 */
export function serializeMetadata(metadata: DocumentMetadata): string {
  return JSON.stringify(metadata, null, 2);
}

/** Page entry in the CRDT-based .content format */
interface CPage {
  id: string;
  idx?: { value: string };
  redir?: { value: number };
  deleted?: { value: number };
}

/** Pages added on the device have no redir, or -1 in the older format */
function toRedir(value: number | undefined): number | null {
  return typeof value === 'number' && value >= 0 ? value : null;
}

function compareIdx(a: string | undefined, b: string | undefined): number {
  if (a === undefined || b === undefined || a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Parse a .content file
 * Supports both the simple format and the newer CRDT-based format used by reMarkable devices
 */
export function parseContent(json: string): DocumentContent {
  const data = JSON.parse(json);

  // Check for CRDT-based format (newer reMarkable firmware)
  // This format has cPages.pages[] with id fields instead of a simple pages array
  if (data.cPages && data.cPages.pages) {
    const entries = (data.cPages.pages as CPage[])
      .filter((p) => !p.deleted?.value)
      .sort((a, b) => compareIdx(a.idx?.value, b.idx?.value));
    const pages = entries.map((p) => p.id);
    const redirs = entries.map((p) => toRedir(p.redir?.value));

    return {
      fileType: data.fileType ?? 'pdf',
      formatVersion: data.formatVersion ?? 2,
      originalPageCount: data.cPages.original?.value,
      pageCount: pages.length,
      pages,
      // Without any redir values, pages follow the PDF order
      redirs: entries.some((p) => p.redir) ? redirs : undefined,
      orientation: data.orientation,
      // Preserve raw data for round-tripping
      _raw: data,
    };
  }

  // Simple format (older or manually created)
  return {
    coverPageNumber: data.coverPageNumber,
    documentMetadata: data.documentMetadata,
    dummyDocument: data.dummyDocument,
    extraMetadata: data.extraMetadata,
    fileType: data.fileType ?? 'pdf',
    fontName: data.fontName,
    formatVersion: data.formatVersion ?? 2,
    lineHeight: data.lineHeight,
    margins: data.margins,
    orientation: data.orientation,
    originalPageCount: data.originalPageCount,
    pageCount: data.pageCount ?? 0,
    pages: data.pages ?? [],
    redirs: Array.isArray(data.redirectionPageMap) && data.redirectionPageMap.length === data.pages?.length
      ? data.redirectionPageMap.map(toRedir)
      : undefined,
    pageTags: data.pageTags,
    sizeInBytes: data.sizeInBytes,
    tags: data.tags,
    textAlignment: data.textAlignment,
    textScale: data.textScale,
    transform: data.transform,
  };
}

/** Two-letter idx values run from "ba" to "zz" */
const MAX_TWO_LETTER_PAGES = 25 * 26;

/**
 * Generate incrementing idx values: "ba", "bb", "bc", ..., "bz", "ca", ...
 * Pages are ordered by comparing these as strings, so longer documents use three letters throughout.
 */
function generateIdxValue(index: number, pageCount: number): string {
  const letter = (n: number) => String.fromCharCode(97 + n);
  const lastTwo = (n: number) => letter(Math.floor(n / 26) % 26) + letter(n % 26);
  if (pageCount <= MAX_TWO_LETTER_PAGES) {
    return lastTwo(index + 26); // Start at "ba"
  }
  return letter(1 + Math.floor(index / 676)) + lastTwo(index); // Start at "baa"
}

/**
 * Serialize a .content file
 * Uses the CRDT-based format expected by newer reMarkable firmware
 */
export function serializeContent(content: DocumentContent): string {
  // Build the cPages structure used by reMarkable devices
  // The 'redir' field maps each page entry to a PDF page index - critical for rendering
  const cPages = {
    lastOpened: {
      timestamp: "1:1",
      value: content.pages[0] || ""
    },
    original: {
      timestamp: "1:1",
      value: content.originalPageCount ?? content.pageCount
    },
    pages: content.pages.map((id, index) => {
      const redir = content.redirs ? content.redirs[index] : index;
      return {
        id,
        idx: {
          timestamp: "1:2",
          value: generateIdxValue(index, content.pages.length)
        },
        // Pages without a PDF page behind them have no redir
        ...(typeof redir === 'number' && { redir: { timestamp: "1:2", value: redir } }),
        template: {
          timestamp: "1:2",
          value: "Blank"
        }
      };
    }),
    uuids: []
  };

  const output: Record<string, unknown> = {
    cPages,
    coverPageNumber: 0,
    customZoomCenterX: 0,
    customZoomCenterY: 936,
    customZoomOrientation: "portrait",
    customZoomPageHeight: 1872,
    customZoomPageWidth: 1404,
    customZoomScale: 1,
    documentMetadata: {},
    extraMetadata: {},
    fileType: content.fileType,
    fontName: "",
    formatVersion: content.formatVersion ?? 2,
    lineHeight: -1,
    orientation: content.orientation ?? "portrait",
    pageCount: content.pageCount,
    pageTags: [],
    sizeInBytes: "0",
    tags: [],
    textAlignment: "justify",
    textScale: 1,
    zoomMode: "bestFit"
  };

  return JSON.stringify(output, null, 2);
}

/**
 * Generate a new UUID (v4)
 */
export function generateUuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Create a new .content file for a document with given page count
 */
export function createContent(pageCount: number, fileType: string = 'pdf'): DocumentContent {
  const pages = Array.from({ length: pageCount }, () => generateUuid());

  return {
    fileType,
    formatVersion: 2,
    pageCount,
    pages,
    orientation: 'portrait',
  };
}

/**
 * Create a new .metadata file
 */
export function createMetadata(visibleName: string): DocumentMetadata {
  const now = new Date().toISOString();

  return {
    deleted: false,
    lastModified: now,
    lastOpened: now,
    lastOpenedPage: 0,
    metadatamodified: false,
    modified: true,
    parent: '', // Root folder
    pinned: false,
    synced: false,
    type: 'DocumentType',
    version: 1,
    visibleName,
  };
}

/**
 * Update a .content file with new page UUIDs
 * Preserves the page order and generates new UUIDs for new pages
 */
export function updateContentPages(
  content: DocumentContent,
  newPageCount: number,
  pageMapping: Map<number, number> // oldIndex -> newIndex
): { content: DocumentContent; pageUuidMapping: Map<string, string> } {
  const newPages: string[] = [];
  const pageUuidMapping = new Map<string, string>(); // oldUuid -> newUuid

  // Generate new UUIDs for all pages
  for (let i = 0; i < newPageCount; i++) {
    newPages.push(generateUuid());
  }

  // Map old page UUIDs to new page UUIDs based on page mapping
  for (const [oldIndex, newIndex] of pageMapping) {
    if (oldIndex < content.pages.length && newIndex < newPages.length) {
      pageUuidMapping.set(content.pages[oldIndex], newPages[newIndex]);
    }
  }

  return {
    content: {
      ...content,
      pageCount: newPageCount,
      pages: newPages,
    },
    pageUuidMapping,
  };
}
