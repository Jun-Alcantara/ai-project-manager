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
import { SlackService, type SlackRequestBody } from './slack.service';

interface EventsRequest extends Request {
  body: SlackRequestBody;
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
}
