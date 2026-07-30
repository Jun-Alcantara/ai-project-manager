import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { createHash, randomBytes, randomInt } from 'crypto';
import { DeviceAuthorization } from '../../entities/device-authorization.entity';
import { TokenService } from './token.service';

/** How long an unapproved request stays valid. Long enough to find the browser. */
const EXPIRY_MS = 10 * 60 * 1000;

/**
 * Ambiguous characters are omitted: no O/0, I/1, or U (which turns short codes
 * into words nobody wants to read aloud). The user retypes this in the worst
 * case, so every removed character is one fewer failed attempt.
 */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTVWXYZ23456789';

function generateUserCode(): string {
  const pick = () =>
    Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  return `${pick()}-${pick()}`;
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export interface DeviceAuthorizationStart {
  userCode: string;
  deviceCode: string;
  verificationUrl: string;
  expiresAt: Date;
  pollIntervalSeconds: number;
}

export type DevicePollResult =
  | { status: 'pending' }
  | { status: 'approved'; token: string }
  | { status: 'denied' }
  | { status: 'expired' }
  | { status: 'unknown' };

/**
 * Issues account tokens through a browser approval instead of a copy-paste.
 *
 * The point of the whole exercise: a credential should never pass through a
 * human's clipboard, a terminal, or a chat transcript. Here the client asks,
 * the user approves in a browser where they are already authenticated, and the
 * token travels back over the client's own polling channel.
 */
@Injectable()
export class DeviceAuthService {
  private readonly logger = new Logger(DeviceAuthService.name);

  constructor(
    @InjectRepository(DeviceAuthorization)
    private readonly deviceRepo: Repository<DeviceAuthorization>,
    private readonly tokenService: TokenService,
  ) {}

  async start(params: {
    hostLabel?: string | null;
    workspacePath?: string | null;
    clientLabel?: string | null;
  }): Promise<DeviceAuthorizationStart> {
    await this.pruneExpired();

    const deviceCode = randomBytes(32).toString('hex');
    // Collisions are vanishingly unlikely but not impossible, and the column is
    // unique — retry rather than 500 on a coin flip.
    let userCode = generateUserCode();
    for (let attempt = 0; attempt < 5; attempt++) {
      const clash = await this.deviceRepo.findOne({ where: { userCode } });
      if (!clash) break;
      userCode = generateUserCode();
    }

    const expiresAt = new Date(Date.now() + EXPIRY_MS);
    await this.deviceRepo.save(
      this.deviceRepo.create({
        userCode,
        deviceCodeHash: hash(deviceCode),
        status: 'pending',
        hostLabel: params.hostLabel?.trim() || null,
        workspacePath: params.workspacePath?.trim() || null,
        clientLabel: params.clientLabel?.trim() || null,
        expiresAt,
      }),
    );

    return {
      userCode,
      deviceCode,
      verificationUrl: `${this.frontendUrl()}/connect/cli?code=${userCode}`,
      expiresAt,
      pollIntervalSeconds: 2,
    };
  }

  /** What the approval page shows before anyone clicks Approve. */
  async describe(userCode: string) {
    const request = await this.findByUserCode(userCode);
    if (!request) throw new NotFoundException('That code is not valid');
    if (this.isExpired(request)) throw new NotFoundException('That code has expired');
    return {
      userCode: request.userCode,
      status: request.status,
      hostLabel: request.hostLabel,
      workspacePath: request.workspacePath,
      clientLabel: request.clientLabel,
      requestedAt: request.createdAt,
      expiresAt: request.expiresAt,
    };
  }

  /**
   * Mints the token. Called from a JWT-authenticated route, so the approving
   * user is whoever is signed into the web app — the browser session is the
   * proof, which is the entire reason this flow needs no password.
   */
  async approve(userCode: string, userId: string): Promise<{ approved: true }> {
    const request = await this.findByUserCode(userCode);
    if (!request) throw new NotFoundException('That code is not valid');
    if (this.isExpired(request)) throw new NotFoundException('That code has expired');
    if (request.status !== 'pending') {
      throw new NotFoundException(`This request was already ${request.status}`);
    }

    const name = request.hostLabel
      ? `${request.hostLabel} (approved in browser)`
      : 'CLI (approved in browser)';
    const { raw } = await this.tokenService.createForUser(userId, name);

    request.status = 'approved';
    request.userId = userId;
    request.issuedToken = raw;
    request.approvedAt = new Date();
    await this.deviceRepo.save(request);

    return { approved: true };
  }

  async deny(userCode: string): Promise<{ denied: true }> {
    const request = await this.findByUserCode(userCode);
    if (!request) throw new NotFoundException('That code is not valid');
    if (request.status === 'pending') {
      request.status = 'denied';
      await this.deviceRepo.save(request);
    }
    return { denied: true };
  }

  /**
   * The client's side. Returns the token exactly once: it's cleared from the
   * row on the way out, so a leaked database row after the fact is worth
   * nothing.
   */
  async poll(deviceCode: string): Promise<DevicePollResult> {
    const request = await this.deviceRepo.findOne({
      where: { deviceCodeHash: hash(deviceCode) },
    });
    if (!request) return { status: 'unknown' };

    if (request.status === 'approved' && request.issuedToken) {
      const token = request.issuedToken;
      request.issuedToken = null;
      request.status = 'claimed';
      await this.deviceRepo.save(request);
      this.logger.log(`Device authorization claimed for user ${request.userId}`);
      return { status: 'approved', token };
    }

    if (request.status === 'denied') return { status: 'denied' };
    if (request.status === 'claimed') return { status: 'unknown' };
    if (this.isExpired(request)) return { status: 'expired' };
    return { status: 'pending' };
  }

  private async findByUserCode(userCode: string) {
    const normalized = userCode.trim().toUpperCase();
    return this.deviceRepo.findOne({ where: { userCode: normalized } });
  }

  private isExpired(request: DeviceAuthorization): boolean {
    return request.expiresAt.getTime() < Date.now();
  }

  /** Unclaimed requests are useless after they expire; don't keep the rows. */
  private async pruneExpired(): Promise<void> {
    await this.deviceRepo
      .delete({ expiresAt: LessThan(new Date(Date.now() - EXPIRY_MS)) })
      .catch((err: unknown) =>
        this.logger.warn(
          `Could not prune expired device authorizations: ${
            err instanceof Error ? err.message : String(err)
          }`,
        ),
      );
  }

  private frontendUrl(): string {
    return (process.env.FRONTEND_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  }
}
