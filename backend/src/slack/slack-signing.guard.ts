import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import * as crypto from 'crypto';

interface SlackRequest extends Request {
  rawBody?: Buffer | string;
}

@Injectable()
export class SlackSigningGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<SlackRequest>();
    const timestamp = request.headers['x-slack-request-timestamp'] as string;
    const signature = request.headers['x-slack-signature'] as string;

    if (!timestamp || !signature) {
      throw new ForbiddenException('Missing Slack signature headers');
    }

    const now = Math.floor(Date.now() / 1000);
    const ts = parseInt(timestamp, 10);

    if (Math.abs(now - ts) > 300) {
      throw new ForbiddenException('Slack request timestamp too old');
    }

    const signingSecret = this.configService.get<string>(
      'SLACK_SIGNING_SECRET',
    );
    if (!signingSecret) {
      throw new ForbiddenException('Slack signing secret not configured');
    }

    const rawBody = request.rawBody;
    const bodyString: string = Buffer.isBuffer(rawBody)
      ? rawBody.toString('utf8')
      : typeof rawBody === 'string'
        ? rawBody
        : '';

    const sigBaseString = `v0:${ts}:${bodyString}`;
    const computedSignature =
      'v0=' +
      crypto
        .createHmac('sha256', signingSecret)
        .update(sigBaseString)
        .digest('hex');

    const signatureBuffer = Buffer.from(signature);
    const computedBuffer = Buffer.from(computedSignature);

    if (
      signatureBuffer.length !== computedBuffer.length ||
      !crypto.timingSafeEqual(computedBuffer, signatureBuffer)
    ) {
      throw new ForbiddenException('Invalid Slack signature');
    }

    return true;
  }
}
