import { lazy, Suspense } from "react";

const MarkdownRenderer = lazy(() => import("./MarkdownRenderer"));

interface Props { content: string; }

export default function LazyMarkdown({ content }: Props) {
  return (
    <Suspense
      fallback={<div style={{ whiteSpace: "pre-wrap", color: "var(--text)" }}>{content}</div>}
    >
      <MarkdownRenderer content={content} />
    </Suspense>
  );
}