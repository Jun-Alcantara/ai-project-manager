import { Controller, Get, Param } from '@nestjs/common';
import { ShortLinksService } from './short-links.service';

/**
 * Resolves a short code to the page it stands for.
 *
 * Unauthenticated, and in its own controller for the same reason as
 * `TaskPreviewController`: `KanbanController` guards every route at the class
 * level, and poking a hole in that guard is exactly the kind of thing that
 * gets copied by accident later.
 *
 * Being public leaks nothing. The answer is a URL built from ids the caller
 * already holds in the code they were given, and the page it names is behind
 * the login wall — a stranger following the link lands on `/login?next=…`.
 *
 * Returns the target rather than a 302 so the redirect happens on the app's
 * own origin: the Next route at `/s/[code]` calls this and redirects, which
 * keeps the short link off the API domain.
 */
@Controller('api/s')
export class ShortLinkController {
  constructor(private readonly shortLinks: ShortLinksService) {}

  @Get(':code')
  resolve(
    @Param('code') code: string,
  ): Promise<{ url: string; taskId: string }> {
    return this.shortLinks.resolve(code);
  }
}
