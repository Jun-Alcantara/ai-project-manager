import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { KanbanService } from './kanban.service';

/**
 * The one unauthenticated window onto a task, and it exists for link previews:
 * the Next app's `generateMetadata` for a board page calls this when the URL
 * carries a `taskId`, so a ticket pasted into Slack unfurls with its title
 * instead of a bare link.
 *
 * Kept in its own controller precisely because `KanbanController` guards every
 * route at the class level — bolting a public route onto it would mean poking a
 * hole in that guard, which is exactly the kind of thing that gets copied by
 * accident later. What may be returned is decided in
 * `KanbanService.getTaskPreview`.
 */
@Controller('api/kanban')
export class TaskPreviewController {
  constructor(private readonly kanbanService: KanbanService) {}

  @Get('tasks/:taskId/preview')
  getPreview(@Param('taskId', ParseUUIDPipe) taskId: string) {
    return this.kanbanService.getTaskPreview(taskId);
  }
}
