import { describe, it, expect } from 'vitest';
import { parseContent, serializeContent } from './content';
import { migrateDocument, type PageAnchor } from './mapper';

type Page = { id: string; redir?: number; deleted?: boolean };

/** .content JSON as written by the device */
const deviceContent = (pages: Page[], pdfPages: number) =>
  JSON.stringify({
    fileType: 'pdf',
    formatVersion: 2,
    cPages: {
      original: { value: pdfPages },
      pages: pages.map((p, i) => ({
        id: p.id,
        idx: { value: `b${String.fromCharCode(97 + i)}` },
        ...(p.redir !== undefined && { redir: { value: p.redir } }),
        ...(p.deleted && { deleted: { value: 1 } }),
      })),
    },
  });

const strokes = (n: number) => new Uint8Array(100).fill(n);
const anchors = (...names: string[]): PageAnchor[] => names.map((anchor, pageIndex) => ({ anchor, pageIndex }));

function migrate(pages: Page[], ink: Record<string, number>, oldAnchors: PageAnchor[], newAnchors: PageAnchor[]) {
  const result = migrateDocument({
    oldContent: parseContent(deviceContent(pages, oldAnchors.length)),
    oldRmFiles: new Map(Object.entries(ink).map(([id, n]) => [id, strokes(n)])),
    oldAnchors,
    newAnchors,
    newPageCount: newAnchors.length,
    newPdf: new Uint8Array(),
    visibleName: 'Test',
  });
  const content = parseContent(result.content);
  return {
    summary: result.summary,
    // [PDF page shown, stroke marker] for each page, in order
    layout: content.pages.map((id, i) => [content.redirs![i], result.rmFiles.get(id)?.[0] ?? null]),
  };
}

describe('migration with pages added on the device', () => {
  it('keeps strokes on the right page after an added page', () => {
    const { layout, summary } = migrate(
      [{ id: 'a', redir: 0 }, { id: 'copy', redir: 0 }, { id: 'b', redir: 1 }, { id: 'c', redir: 2 }],
      { a: 1, copy: 2, b: 3, c: 4 },
      anchors('day-1', 'day-2', 'day-3'),
      anchors('cover', 'day-1', 'day-2', 'day-3')
    );
    expect(layout).toEqual([[0, null], [1, 1], [1, 2], [2, 3], [3, 4]]);
    expect(summary).toMatchObject({ pagesWithStrokes: 3, addedPages: 1, addedPagesWithStrokes: 1, unmatchedPagesWithStrokes: 0 });
  });

  it('keeps blank added pages after the page they followed, in order', () => {
    const { layout } = migrate(
      [{ id: 'x' }, { id: 'a', redir: 0 }, { id: 'y' }, { id: 'z' }, { id: 'b', redir: 1 }],
      { x: 1, y: 2, z: 3, b: 4 },
      anchors('day-1', 'day-2'),
      anchors('day-1', 'day-2')
    );
    expect(layout).toEqual([[null, 1], [0, null], [null, 2], [null, 3], [1, 4]]);
  });

  it('ignores deleted pages', () => {
    const { layout } = migrate(
      [{ id: 'old', redir: 0, deleted: true }, { id: 'a', redir: 0 }, { id: 'b', redir: 1 }],
      { a: 1, b: 2 },
      anchors('day-1', 'day-2'),
      anchors('day-1', 'day-2')
    );
    expect(layout).toEqual([[0, 1], [1, 2]]);
  });

  it('reports handwriting with no matching page', () => {
    const { layout, summary } = migrate(
      [{ id: 'a', redir: 0 }, { id: 'copy', redir: 0 }, { id: 'b', redir: 1 }],
      { a: 1, copy: 2, b: 3 },
      anchors('week-1', 'day-1'),
      anchors('day-1')
    );
    expect(layout).toEqual([[0, 3]]);
    expect(summary).toMatchObject({ pagesWithStrokes: 1, addedPages: 0, unmatchedPagesWithStrokes: 2 });
  });
});

describe('content page order', () => {
  it('reads inserted pages from the older redirectionPageMap format', () => {
    const content = parseContent(JSON.stringify({ pageCount: 3, pages: ['a', 'x', 'b'], redirectionPageMap: [0, -1, 1] }));
    expect(content.redirs).toEqual([0, null, 1]);
  });

  it.each([3, 650, 651, 1500])('writes unique, ascending page keys for %i pages', (count) => {
    const pages = Array.from({ length: count }, (_, i) => `p${i}`);
    const output = JSON.parse(serializeContent({ fileType: 'pdf', pageCount: count, pages }));
    const keys: string[] = output.cPages.pages.map((p: { idx: { value: string } }) => p.idx.value);
    expect(keys[0]).toMatch(/^baa?$/);
    expect(keys.every((k) => /^[a-z]+$/.test(k))).toBe(true);
    expect(keys).toEqual([...new Set(keys)].sort());
  });
});
