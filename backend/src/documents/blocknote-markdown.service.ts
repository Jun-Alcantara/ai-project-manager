import { Injectable } from '@nestjs/common';
import type { ServerBlockNoteEditor } from '@blocknote/server-util';
import type { BlockNode } from './block-tree';

/**
 * BlockNote's own block <-> markdown conversion, run on the server. The
 * browser used to be the only place markdown was made; with partial saves the
 * browser never holds the whole body at the moment of a write, so the backend
 * rebuilds the markdown copy itself — and an AI edit never involves a browser
 * at all.
 *
 * Loaded with a dynamic import on first use: the package ships a CommonJS
 * build, but it fails to load (a bundled dependency's default-export interop
 * is broken), so only its ES module build works from this CommonJS app.
 */
@Injectable()
export class BlockNoteMarkdownService {
  private editor: Promise<ServerBlockNoteEditor> | null = null;

  private getEditor(): Promise<ServerBlockNoteEditor> {
    if (!this.editor) {
      this.editor = import('@blocknote/server-util').then((m) =>
        m.ServerBlockNoteEditor.create(),
      );
      // A failed load should be retried on the next call, not cached forever.
      this.editor.catch(() => {
        this.editor = null;
      });
    }
    return this.editor;
  }

  /** Lossy markdown for a block tree — the same output the editor produces. */
  async toMarkdown(tree: BlockNode[]): Promise<string> {
    if (tree.length === 0) return '';
    const editor = await this.getEditor();
    const markdown = await editor.blocksToMarkdownLossy(tree as never);
    return markdown.trim();
  }

  /** Parses markdown into a block tree, each block with a fresh id. */
  async fromMarkdown(markdown: string): Promise<BlockNode[]> {
    if (!markdown.trim()) return [];
    const editor = await this.getEditor();
    return await editor.tryParseMarkdownToBlocks(markdown);
  }
}
