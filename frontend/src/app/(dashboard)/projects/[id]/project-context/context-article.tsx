import { Separator } from "@heroui/react";
import type { ContextContent } from "./data";

export function ContextArticle({ title, body }: ContextContent) {
  return (
    <article className="prose prose-sm max-w-none">
      <h2 className="mb-4 text-xl font-semibold text-foreground">{title}</h2>
      <Separator className="mb-4" />
      <div className="space-y-4 leading-relaxed text-sm text-foreground">
        {body.split("\n\n").map((paragraph, i) => (
          <p key={i}>{paragraph}</p>
        ))}
      </div>
    </article>
  );
}
