import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { UploadsService } from '../uploads/uploads.service';
import { extensionFor, isDataUrl, parseDataUrl } from './inline-images';

/** Rows looked at per sweep query, so the big strings are never all in memory. */
const SWEEP_BATCH_SIZE = 50;

/**
 * Same digest the sweep computes in SQL, so a hash taken in Postgres and one
 * taken here name the same data URL.
 */
const SQL_URL_HASH = `encode(sha256(convert_to(props->>'url', 'UTF8')), 'hex')`;

function hashUrl(url: string): string {
  return createHash('sha256').update(url, 'utf8').digest('hex');
}

/** `dataSource.query` hands back `[rows, rowCount]` for an UPDATE on Postgres. */
function affectedRows(result: unknown): number {
  if (
    Array.isArray(result) &&
    result.length === 2 &&
    typeof result[1] === 'number'
  ) {
    return result[1];
  }
  return Array.isArray(result) ? result.length : 0;
}

/**
 * Moves media pasted inline as data URLs out of block props and into uploaded
 * files.
 *
 * A pasted image is a few hundred KB of base64 in `props.url`. Left there it
 * rides along in every read of the document, and every revision that copies
 * the block copies the picture again. Uploading it once and keeping only the
 * link makes the row as small as any other image block.
 */
@Injectable()
export class InlineImagesService {
  private readonly logger = new Logger(InlineImagesService.name);

  constructor(
    private readonly uploads: UploadsService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Swaps data URLs for uploaded URLs in rows about to be saved.
   *
   * Never throws: a picture that cannot be uploaded (a type or size the upload
   * rules refuse) stays inline, which is how it arrived — failing the save
   * over it would lose the user's other edits.
   */
  async extractFromRows<
    T extends { id: string; props: Record<string, unknown> },
  >(
    rows: T[],
  ): Promise<{
    rows: T[];
    rewritten: Record<string, Record<string, unknown>>;
  }> {
    const rewritten: Record<string, Record<string, unknown>> = {};
    // The same picture pasted twice in one save is stored once.
    const uploaded = new Map<string, Promise<string | null>>();

    const out = await Promise.all(
      rows.map(async (row) => {
        const url = row.props?.url;
        if (!isDataUrl(url)) return row;

        const hash = hashUrl(url);
        let pending = uploaded.get(hash);
        if (!pending) {
          pending = this.upload(url, `block ${row.id}`);
          uploaded.set(hash, pending);
        }
        const newUrl = await pending;
        if (!newUrl) return row;

        const props = { ...row.props, url: newUrl };
        rewritten[row.id] = props;
        return { ...row, props };
      }),
    );

    return { rows: out, rewritten };
  }

  /**
   * Converts data URLs that are already stored, in both the live blocks and
   * their history. Safe to run again: it only ever touches rows still holding
   * a data URL.
   *
   * Only ids and hashes are read in bulk; the URL itself is fetched once per
   * distinct picture, so a table full of pasted screenshots does not have to
   * fit in memory. A picture whose upload fails is remembered by hash and left
   * out of later batches, or the loop would keep picking it up forever.
   *
   * The live row's `version` is left alone on purpose. It is the edit-conflict
   * token, and bumping it would make the next save from an open editor look
   * like it raced someone — though the content the user sees has not changed.
   */
  async sweep(): Promise<number> {
    const uploadedByHash = new Map<string, string>();
    const failedHashes = new Set<string>();
    let updated = 0;

    for (;;) {
      const failed = [...failedHashes];
      const blocks = await this.dataSource.query<
        { documentId: string; id: string; hash: string }[]
      >(
        `SELECT "documentId", "id", ${SQL_URL_HASH} AS "hash"
           FROM "document_blocks"
          WHERE props->>'url' LIKE 'data:%'
            AND ${SQL_URL_HASH} <> ALL($1::text[])
          LIMIT $2`,
        [failed, SWEEP_BATCH_SIZE],
      );
      const revisions = await this.dataSource.query<
        { id: string; hash: string }[]
      >(
        `SELECT "id", ${SQL_URL_HASH} AS "hash"
           FROM "document_block_revisions"
          WHERE props->>'url' LIKE 'data:%'
            AND ${SQL_URL_HASH} <> ALL($1::text[])
          LIMIT $2`,
        [failed, SWEEP_BATCH_SIZE],
      );

      if (blocks.length === 0 && revisions.length === 0) break;

      const hashes = new Set([
        ...blocks.map((b) => b.hash),
        ...revisions.map((r) => r.hash),
      ]);
      for (const hash of hashes) {
        if (uploadedByHash.has(hash) || failedHashes.has(hash)) continue;
        const url = await this.fetchUrl(hash);
        const newUrl = url ? await this.upload(url, `hash ${hash}`) : null;
        if (url && newUrl) {
          uploadedByHash.set(hash, newUrl);
          // The markdown copy embeds the same data URL as `![](data:...)`;
          // swap it there too, or the AI-facing copy keeps the whole blob.
          await this.dataSource.query(
            `UPDATE "documents" SET "content" = replace("content", $1, $2)
              WHERE strpos("content", $1) > 0`,
            [url, newUrl],
          );
        } else {
          failedHashes.add(hash);
        }
      }

      // The hash is checked again on write, so a block edited since the
      // select keeps its new content rather than being overwritten.
      for (const block of blocks) {
        const newUrl = uploadedByHash.get(block.hash);
        if (!newUrl) continue;
        updated += affectedRows(
          await this.dataSource.query(
            `UPDATE "document_blocks"
                SET "props" = jsonb_set(props, '{url}', to_jsonb($1::text))
              WHERE "documentId" = $2 AND "id" = $3
                AND props->>'url' LIKE 'data:%'
                AND ${SQL_URL_HASH} = $4`,
            [newUrl, block.documentId, block.id, block.hash],
          ),
        );
      }
      for (const revision of revisions) {
        const newUrl = uploadedByHash.get(revision.hash);
        if (!newUrl) continue;
        updated += affectedRows(
          await this.dataSource.query(
            `UPDATE "document_block_revisions"
                SET "props" = jsonb_set(props, '{url}', to_jsonb($1::text))
              WHERE "id" = $2
                AND props->>'url' LIKE 'data:%'
                AND ${SQL_URL_HASH} = $3`,
            [newUrl, revision.id, revision.hash],
          ),
        );
      }
    }

    if (updated > 0 || failedHashes.size > 0) {
      this.logger.log(
        `Moved inline media out of ${updated} block row(s)` +
          (failedHashes.size > 0
            ? `; ${failedHashes.size} picture(s) could not be uploaded and stay inline`
            : ''),
      );
    }
    return updated;
  }

  /** One stored copy of the data URL with this hash, from either table. */
  private async fetchUrl(hash: string): Promise<string | null> {
    for (const table of ['document_blocks', 'document_block_revisions']) {
      const rows = await this.dataSource.query<{ url: string }[]>(
        `SELECT props->>'url' AS "url"
           FROM "${table}"
          WHERE props->>'url' LIKE 'data:%'
            AND ${SQL_URL_HASH} = $1
          LIMIT 1`,
        [hash],
      );
      if (rows[0]?.url) return rows[0].url;
    }
    return null;
  }

  /** The uploaded URL, or null (logged) when the bytes cannot be stored. */
  private async upload(url: string, label: string): Promise<string | null> {
    const parsed = parseDataUrl(url);
    if (!parsed) {
      this.logger.warn(`Inline media in ${label} is not a base64 data URL`);
      return null;
    }
    try {
      const saved = await this.uploads.save({
        originalname: `pasted-${randomUUID()}${extensionFor(parsed.mimeType)}`,
        mimetype: parsed.mimeType,
        size: parsed.buffer.length,
        buffer: parsed.buffer,
      });
      return saved.url;
    } catch (error) {
      this.logger.warn(
        `Could not upload inline media in ${label} (${parsed.mimeType}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return null;
    }
  }
}
