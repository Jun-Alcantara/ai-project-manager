import {
  Controller,
  Post,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { Request } from 'express';
import { SlackSigningGuard } from './slack-signing.guard';
import {
  SlackService,
  type SlackRequestBody,
  type SlackSlashCommandPayload,
} from './slack.service';

interface EventsRequest extends Request {
  body: SlackRequestBody;
}

interface SlackRequest extends Request {
  rawBody?: Buffer | string;
}

function parseUrlEncoded(bodyString: string): SlackSlashCommandPayload {
  const params = new URLSearchParams(bodyString);
  return {
    command: params.get('command') ?? '',
    text: params.get('text') ?? '',
    channel_id: params.get('channel_id') ?? '',
    channel_name: params.get('channel_name') ?? '',
    user_id: params.get('user_id') ?? '',
    user_name: params.get('user_name') ?? '',
    team_id: params.get('team_id') ?? '',
    team_domain: params.get('team_domain') ?? '',
    trigger_id: params.get('trigger_id') ?? '',
    response_url: params.get('response_url') ?? '',
  };
}

@Controller('api/slack')
export class SlackController {
  constructor(private readonly slackService: SlackService) {}

  @Post('events')
  @UseGuards(SlackSigningGuard)
  @HttpCode(HttpStatus.OK)
  handleEvent(@Req() req: EventsRequest) {
    return this.slackService.handleEvent(req.body);
  }

  @Post('commands')
  @UseGuards(SlackSigningGuard)
  @HttpCode(HttpStatus.OK)
  handleSlashCommand(@Req() req: SlackRequest) {
    const rawBody = req.rawBody;
    const bodyString: string = Buffer.isBuffer(rawBody)
      ? rawBody.toString('utf8')
      : typeof rawBody === 'string'
        ? rawBody
        : '';
    const payload = parseUrlEncoded(bodyString);
    return this.slackService.handleSlashCommand(payload);
  }
}
