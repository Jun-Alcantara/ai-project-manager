import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';
import { UserApiToken } from '../../entities/user-api-token.entity';
import { ProjectApiToken } from '../../entities/project-api-token.entity';

export const TOKEN_PREFIX_LENGTH = 14;

/**
 * Both token kinds share the `ppt_` prefix. Distinct prefixes would let the
 * resolver skip a lookup, but the shipped plugin validates tokens against
 * `ppt_` and would flag anything else as malformed.
 */
export function generateToken(): {
  raw: string;
  prefix: string;
  hash: Promise<string>;
} {
  const raw = 'ppt_' + randomBytes(18).toString('hex');
  return {
    raw,
    prefix: raw.slice(0, TOKEN_PREFIX_LENGTH),
    hash: bcrypt.hash(raw, 10),
  };
}

export type ResolvedToken =
  | {
      kind: 'user';
      userId: string;
      tokenId: string;
      tokenName: string;
      createdAt: Date;
      lastUsedAt: Date | null;
    }
  | {
      kind: 'project';
      userId: string;
      /** Project tokens stay pinned to the project they were issued for. */
      projectId: string;
      tokenId: string;
      tokenName: string;
      createdAt: Date;
      lastUsedAt: Date | null;
    };

export type TokenFailure =
  | { reason: 'malformed' }
  | { reason: 'revoked'; revokedAt: Date }
  | { reason: 'unknown' };

/**
 * Resolves a raw bearer token to an identity.
 *
 * Every caller that used to bcrypt-scan the token tables goes through here —
 * the auth guard, `whoami`, and the MCP tools — so there is one definition of
 * what a token means and one place that records `lastUsedAt`.
 */
@Injectable()
export class TokenService {
  constructor(
    @InjectRepository(UserApiToken)
    private readonly userTokenRepo: Repository<UserApiToken>,
    @InjectRepository(ProjectApiToken)
    private readonly projectTokenRepo: Repository<ProjectApiToken>,
  ) {}

  isWellFormed(raw: string): boolean {
    return raw.startsWith('ppt_') && raw.length > TOKEN_PREFIX_LENGTH;
  }

  /**
   * Account tokens are checked first: they're the forward path, and a project
   * token only ever narrows what the caller can reach.
   *
   * Returns the failure reason rather than throwing, because the right response
   * differs by caller — the guard turns it into a 401, `whoami` reports it as
   * data so a client can explain the problem to a user.
   */
  async resolve(raw: string): Promise<ResolvedToken | TokenFailure> {
    if (!this.isWellFormed(raw)) return { reason: 'malformed' };

    const tokenPrefix = raw.slice(0, TOKEN_PREFIX_LENGTH);

    const userTokens = await this.userTokenRepo.find({
      where: { tokenPrefix },
    });
    for (const token of userTokens) {
      if (await bcrypt.compare(raw, token.tokenHash)) {
        if (token.revokedAt) {
          return { reason: 'revoked', revokedAt: token.revokedAt };
        }
        await this.touch(this.userTokenRepo, token.id);
        return {
          kind: 'user',
          userId: token.userId,
          tokenId: token.id,
          tokenName: token.name,
          createdAt: token.createdAt,
          lastUsedAt: token.lastUsedAt,
        };
      }
    }

    const projectTokens = await this.projectTokenRepo.find({
      where: { tokenPrefix },
    });
    for (const token of projectTokens) {
      if (await bcrypt.compare(raw, token.tokenHash)) {
        await this.touch(this.projectTokenRepo, token.id);
        return {
          kind: 'project',
          userId: token.userId,
          projectId: token.projectId,
          tokenId: token.id,
          tokenName: token.name,
          createdAt: token.createdAt,
          lastUsedAt: token.lastUsedAt,
        };
      }
    }

    return { reason: 'unknown' };
  }

  /** Pulls the raw token out of an Authorization header, if there is one. */
  extractBearer(authHeader: string | undefined): string | null {
    if (!authHeader?.startsWith('Bearer ')) return null;
    const raw = authHeader.slice(7).trim();
    return raw.length > 0 ? raw : null;
  }

  async listForUser(userId: string): Promise<UserApiToken[]> {
    return this.userTokenRepo.find({
      where: { userId, revokedAt: IsNull() },
      order: { createdAt: 'DESC' },
    });
  }

  async createForUser(
    userId: string,
    name: string,
  ): Promise<{ token: UserApiToken; raw: string }> {
    const { raw, prefix, hash } = generateToken();
    const token = this.userTokenRepo.create({
      userId,
      name,
      tokenHash: await hash,
      tokenPrefix: prefix,
    });
    await this.userTokenRepo.save(token);
    return { token, raw };
  }

  /** Soft revoke, scoped to the owner so one user can't revoke another's. */
  async revokeForUser(userId: string, tokenId: string): Promise<boolean> {
    const result = await this.userTokenRepo.update(
      { id: tokenId, userId, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    return (result.affected ?? 0) > 0;
  }

  private async touch(
    repo: Repository<UserApiToken | ProjectApiToken>,
    id: string,
  ): Promise<void> {
    // Fire-and-forget: a failed bookkeeping write must not fail the request.
    await repo
      .update({ id }, { lastUsedAt: new Date() })
      .catch(() => undefined);
  }
}
