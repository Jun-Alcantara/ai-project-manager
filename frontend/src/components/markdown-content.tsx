"use client";

import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Highlight, themes } from "prism-react-renderer";
import { ClipboardIcon } from "@heroicons/react/24/outline";
import { userIdFromMentionHref } from "@/lib/mentions";

function extractCodeText(children: React.ReactNode): string {
  if (typeof children === "string") return children;
  if (Array.isArray(children))
    return children.map((c) => (typeof c === "string" ? c : "")).join("");
  return "";
}

function CodeBlock({ language, code }: { language?: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="group relative my-2 rounded-md border border-border overflow-hidden">
      <div className="flex items-center justify-between bg-surface px-3 py-1.5 border-b border-border">
        <span className="text-[11px] text-muted font-mono">
          {language || "text"}
        </span>
        <button
          onClick={handleCopy}
          className="flex items-center gap-1 text-[11px] text-muted hover:text-foreground transition-colors"
        >
          {copied ? (
            <span className="text-[11px]">Copied!</span>
          ) : (
            <>
              <ClipboardIcon aria-hidden="true" className="size-3" />
              Copy
            </>
          )}
        </button>
      </div>
      <Highlight
        theme={themes.vsDark}
        code={code.trimEnd()}
        language={language || "text"}
      >
        {({ style, tokens, getLineProps, getTokenProps }) => (
          <pre
            className="overflow-x-auto p-3 text-[13px] leading-relaxed"
            style={style}
          >
            <code>
              {tokens.map((line, i) => (
                <div key={i} {...getLineProps({ line, key: i })}>
                  {line.map((token, key) => (
                    <span key={key} {...getTokenProps({ token, key })} />
                  ))}
                </div>
              ))}
            </code>
          </pre>
        )}
      </Highlight>
    </div>
  );
}

export function MarkdownContent({ content }: { content: string }) {
  if (!content.trim()) return null;

  return (
    <div className="text-foreground leading-relaxed text-sm [&_p]:my-2 [&_ul]:my-2 [&_ul]:pl-4 [&_ul]:list-disc [&_ol]:my-2 [&_ol]:pl-4 [&_ol]:list-decimal [&_li]:my-0.5 [&_h1]:text-xl [&_h2]:text-lg [&_h3]:text-base [&_h4]:text-sm [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-semibold [&_h1]:mt-6 [&_h1]:mb-3 [&_h2]:mt-5 [&_h2]:mb-2 [&_h3]:mt-4 [&_h4]:mt-3 [&_hr]:border-border [&_hr]:my-4 [&_a]:text-accent [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted [&_blockquote]:my-2 [&_table]:w-full [&_table]:border-collapse [&_table]:my-2 [&_th]:border [&_th]:border-border [&_th]:bg-surface-secondary [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-left [&_th]:text-xs [&_th]:font-medium [&_td]:border [&_td]:border-border [&_td]:px-3 [&_td]:py-1.5 [&_td]:text-xs [&_tr]:even:bg-surface/30 [&_:not(pre)>code]:rounded [&_:not(pre)>code]:bg-surface-secondary [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:text-[13px] [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:before:content-none [&_:not(pre)>code]:after:content-none [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:border [&_pre]:border-border [&_pre]:p-3 [&_pre]:text-[13px] [&_pre]:font-mono [&_pre]:whitespace-pre [&_pre]:bg-[#1e1e1e] [&_pre]:text-[#d4d4d4]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          // A mention is stored as a link to `#mention-<uuid>` so it survives
          // the markdown round-trip. It is not somewhere to navigate to, so it
          // renders as a chip rather than an anchor.
          a({ href, children, ...props }) {
            if (href && userIdFromMentionHref(href)) {
              return (
                <span className="rounded bg-accent/15 px-1 py-0.5 text-[13px] font-medium text-accent">
                  {children}
                </span>
              );
            }
            return (
              <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
                {children}
              </a>
            );
          },
          code({ className, children, ...props }) {
            const match = /language-(\w+)/.exec(className || "");
            const codeStr = extractCodeText(children).replace(/\n$/, "");

            if (match) {
              return <CodeBlock language={match[1]} code={codeStr} />;
            }

            return (
              <code className={className} {...props}>
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
