import { useState } from "react";
import InteractiveQuiz from "./InteractiveQuiz";
import type { QuizQuestion } from "./InteractiveQuiz";
import "../styles/studyresponse.css";
import MarkdownRenderer from "./MarkdownRenderer";

interface Video {
  id: { videoId: string };
  snippet: { title: string; channelTitle: string; thumbnails: { high: { url: string } } };
}

export interface StudyData {
  overview?: string;
  explanation: string;
  summary: string;
  keyNotes: string[];
  quiz: QuizQuestion[];
  videos?: Video[];
  fileName?: string;
  extractedLength?: number;
  usedLength?: number;
  pages?: number | null;
  coverage?: "full" | "spread" | "query";
  userQuery?: string | null;
}

interface Props {
  data: StudyData;
  onCopy?: () => void;
  onSaveNote?: () => void;
  copied?: boolean;
  savingNote?: boolean;
    onMakeFlashcards?: () => void;
}

export default function StudyResponse({ data, onCopy, onSaveNote, onMakeFlashcards, copied, savingNote }: Props) {
  const [showVideos, setShowVideos] = useState(false);
  // Drop malformed questions so one bad item from the AI can't crash the page
  const quiz = (data.quiz ?? []).filter(
    q => q && typeof q.question === "string" && q.options && typeof q.options === "object" && Object.keys(q.options).length >= 2
  );
  return (
    <div className="study-response">
      {data.fileName && (
        <div className="study-source-banner">
          📄 Generated from <strong>{data.fileName}</strong>
          {data.extractedLength ? (
            <span className="study-chars">
              {data.pages ? `${data.pages} pages · ` : ""}{data.extractedLength.toLocaleString()} characters extracted
            </span>
          ) : null}
        </div>
      )}

      {data.fileName && data.coverage && data.coverage !== "full" && (
        <div className="study-coverage-note">
          {data.coverage === "query"
            ? "ℹ️ This is a long document, so I focused on the sections most relevant to your question."
            : "ℹ️ This is a long document, so I sampled excerpts from across the whole file. Ask a specific question to go deeper on one topic."}
        </div>
      )}

      {data.userQuery && (
        <div className="study-userq-banner">
          💬 Your question: <strong>{data.userQuery}</strong>
        </div>
      )}

      <div className="study-card">
        <div className="study-card-header">
          <span className="study-card-badge">🤖 AI Answer</span>
          <div className="study-card-actions">
            {onCopy && <button className="study-action-btn" onClick={onCopy}>{copied ? "✓ Copied" : "Copy"}</button>}
           
          </div>
        </div>

                <div className="study-card-body">
          {data.overview && (
            <section className="study-section">
              <h2 className="study-h2">📄 Document Overview</h2>
              <p className="study-p">{data.overview}</p>
            </section>
          )}

          {data.summary && (
            <section className="study-section">
              <h2 className="study-h2">📝 Summary</h2>
              <MarkdownRenderer content={data.summary} />
            </section>
          )}

          {data.keyNotes?.length > 0 && (
            <section className="study-section">
              <h2 className="study-h2">🔑 Key Notes</h2>
              <MarkdownRenderer content={data.keyNotes.map(n => `- ${n}`).join("\n")} />
            </section>
          )}

          {data.explanation && (
            <section className="study-section">
              <h2 className="study-h2">📖 Explanation</h2>
              <MarkdownRenderer content={data.explanation} />
            </section>
          )}
        </div>
      </div>

      {/* ACTIONS (what to do next with this answer) */}
      {(onSaveNote || onMakeFlashcards) && (
        <div className="study-actions">
          {onSaveNote && (
            <button className="study-action-primary" onClick={onSaveNote} disabled={savingNote}>
              {savingNote ? "Saving…" : "📝 Save to Notes"}
            </button>
          )}
          {onMakeFlashcards && (
            <button className="study-action-primary" onClick={onMakeFlashcards}>
              🃏 Make flashcards
            </button>
          )}
        </div>
      )}
      
            {/* QUIZ (always visible, right under the answer) */}
      {quiz.length > 0 && (
        <div className="study-quiz-section">
          <h2 className="study-h2">❓ Test yourself ({quiz.length} questions)</h2>
          <InteractiveQuiz questions={quiz} />
        </div>
      )}

      {/* OPTIONAL VIDEOS TOGGLE */}
      {data.videos && data.videos.length > 0 && (
        <div className="study-toggle-section">
          <button className="study-toggle-btn" onClick={() => setShowVideos(v => !v)}>
            <span>📺 Related Videos ({data.videos.length})</span>
            <span className={`study-chevron ${showVideos ? "open" : ""}`}>▾</span>
          </button>
          {showVideos && (
            <div className="video-grid">
              {data.videos.map((v, i) => (
                <a key={i} href={`https://www.youtube.com/watch?v=${v.id.videoId}`} target="_blank" rel="noreferrer" className="video-card">
                  <div className="video-thumb-wrap">
                    <img src={v.snippet.thumbnails.high.url} alt={v.snippet.title} />
                    <span className="video-play-overlay">▶</span>
                  </div>
                  <div className="video-info">
                    <h4>{v.snippet.title}</h4>
                    <p>{v.snippet.channelTitle}</p>
                  </div>
                </a>
              ))}
            </div>
          )}
        </div>
      )}

    
    </div>
  );
}