import { useState, useRef, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import StudyResponse from "./StudyResponse";
import type { StudyData } from "./StudyResponse";
import { API } from "../config";
import { useGamification } from "../hooks/useGamification";
import "../styles/dashboard.css";
import { authorizedFetch } from "../lib/authorizedFetch";
import { collection, addDoc, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase";
import { useToast } from "../context/ToastContext";
import { useNavigate } from "react-router-dom";

const ACCEPTED_FILE_TYPES = ".pdf,.txt,.docx,.md,.csv,.json,.rtf";
const MAX_FILE_BYTES = 10 * 1024 * 1024; // matches the server limit
const ALLOWED_EXTENSIONS = ["pdf", "txt", "docx", "md", "csv", "json", "rtf"];
export default function Dashboard() {
  const { user } = useAuth();
  const { awardXP } = useGamification();
    const toast = useToast();

  const [query, setQuery] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [listening, setListening] = useState(false);
  const [loading, setLoading] = useState(false);
  
  const [response, setResponse] = useState<StudyData | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"search" | "pdf">("search");
  const [copied, setCopied] = useState(false);
    const navigate = useNavigate();
  // The question or file name the current answer was generated for
  const [submittedTopic, setSubmittedTopic] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const abortRef = useRef<AbortController | null>(null);

  // Cancel any in-flight request if the page is left
  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const isFileMode = (f: File | null) => !!f;

    const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() && !file) return;

    setLoading(true);
    setError("");
    setResponse(null);

    const controller = new AbortController();
    abortRef.current = controller;

    const formData = new FormData();
    formData.append("query", query.trim());
    formData.append("mode", isFileMode(file) ? "pdf" : "search");
    if (file) formData.append("file", file);

    try {
      const res = await authorizedFetch(API.search, { method: "POST", body: formData, signal: controller.signal });
      const data = await res.json();
      if (controller.signal.aborted) return; // cancelled, drop the reply
      if (data.error) { setError(`⚠️ ${data.error}`); return; }
      setResponse(data);
      setSubmittedTopic(query.trim() || (file ? file.name.replace(/\.[^.]+$/, "") : ""));
      void awardXP(isFileMode(file) ? "pdf" : "search").catch(console.error);

      if (user) {
        try {
          const key = `studyflow_searches_${user.uid}`;
          const existing = JSON.parse(localStorage.getItem(key) || "[]");
          existing.unshift({ query: query.trim() || file?.name || "Document upload", subject: "General", timestamp: new Date().toISOString() });
          localStorage.setItem(key, JSON.stringify(existing.slice(0, 50)));
        } catch (e) {
          console.error("Search log error:", e);
        }
      }
    } catch {
      if (controller.signal.aborted) return; // cancelled on purpose, no error
      setError("⚠️ Could not reach the AI — please try again in a moment.");
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  };

  const handleFile = (f: File) => {
    const ext = f.name.split(".").pop()?.toLowerCase() ?? "";

    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      setError(
        ext === "doc"
          ? "⚠️ Old .doc files aren't supported. Save it as .docx or PDF and try again."
          : "⚠️ That file type isn't supported. Use PDF, DOCX, TXT, MD, CSV, JSON or RTF."
      );
      return;
    }
    if (f.size > MAX_FILE_BYTES) {
      setError(`⚠️ That file is ${(f.size / 1048576).toFixed(1)} MB. The limit is 10 MB.`);
      return;
    }

    setError("");
    setFile(f);
    setMode("pdf");
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files[0];
    if (f) handleFile(f);
  };

    const startVoice = () => {
    if (listening) return;

    const SpeechRecognitionCtor =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognitionCtor) {
      setError("⚠️ Voice input isn't supported in this browser. Try Chrome or Edge.");
      return;
    }

    setError("");
    const recognition = new SpeechRecognitionCtor();
    recognition.lang = "en-US";
    recognition.onresult = (event: any) => {
      setQuery(event.results[0][0].transcript);
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);

    try {
      recognition.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  };

  const handleCopy = () => {
    if (!response) return;
    const text = `${response.explanation}\n\n${response.summary}\n\n${response.keyNotes?.join("\n")}`;
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

    const handleMakeFlashcards = () => {
    if (!submittedTopic) {
      toast.info("Ask a question first, then make flashcards from it.");
      return;
    }
    // For an uploaded document, also pass the summary and key notes so the cards
    // are about the content, not just the file name
    const content = response?.fileName
      ? [response.summary, ...(response.keyNotes ?? []).map(n => `- ${n}`)].filter(Boolean).join("\n")
      : "";
    navigate("/flashcards", { state: { topic: submittedTopic, content } });
  };
  const [savingNote, setSavingNote] = useState(false);

  const handleSaveAsNote = async () => {
    if (!response || !user || savingNote) return;
    setSavingNote(true);
    const content = [
      response.overview ? `${response.overview}\n` : "",
      response.explanation,
      "\nSummary:\n" + response.summary,
      "\nKey Notes:\n" + (response.keyNotes || []).map(n => `• ${n}`).join("\n"),
    ].join("\n");

    try {
      // Write to the same "notes" Firestore collection the Notes page reads
      // from, so saved notes show up there immediately.
      await addDoc(collection(db, "notes"), {
        userId: user.uid,
        title: submittedTopic || response.fileName || "AI Generated Note",
        content,
        subject: "Other",
        tags: [],
        pinned: false,
        createdAt: serverTimestamp(),
      });
      void awardXP("note").catch(console.error);
      toast.success("Saved to Notes");
    } catch (e) {
      console.error("Save note error:", e);
      toast.error("Couldn't save the note. Please try again.");
    } finally {
      setSavingNote(false);
    }
  };

  return (
    <div className="dashboard">
      <div className="dashboard-hero">
        <h1>What do you want to study today?</h1>
        <p className="dashboard-sub">Ask a question, upload a document, or use your voice.</p>
      </div>

      <div className="dash-tabs">
        <button className={`dash-tab ${mode === "search" ? "active" : ""}`} onClick={() => { setMode("search"); setFile(null); }}>
          🔍 Ask a question
        </button>
        <button className={`dash-tab ${mode === "pdf" ? "active" : ""}`} onClick={() => setMode("pdf")}>
          📄 Upload Document
        </button>
      </div>

      {mode === "search" && (
        <form className="search-box" onSubmit={handleSubmit}>
          <input
            type="text"
            placeholder="Ask anything — e.g. 'Explain Newton's laws of motion'"
            value={query}
            onChange={e => setQuery(e.target.value)}
            autoFocus
          />
          <label className="upload-btn" title="Attach a file">
            <input type="file" accept={ACCEPTED_FILE_TYPES} onChange={e => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ""; }} />
            📎
          </label>
          <button type="button" className="voice-btn" onClick={startVoice} title="Voice input">🎤</button>
          <button type="submit" className="go-btn" disabled={loading || (!query.trim() && !file)}>
            {loading ? <span className="go-spinner" /> : "➜"}
          </button>
        </form>
      )}

      {mode === "pdf" && (
        <div className="pdf-section">
          <div
            className={`pdf-dropzone ${dragOver ? "drag-over" : ""} ${file ? "has-file" : ""}`}
            onDragOver={e => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPTED_FILE_TYPES}
              hidden
              onChange={e => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ""; }}
            />
            {file ? (
              <div className="pdf-file-preview">
                <span className="pdf-file-icon">📄</span>
                <div>
                  <p className="pdf-file-name">{file.name}</p>
                  <p className="pdf-file-size">{(file.size / 1024).toFixed(1)} KB</p>
                </div>
                <button className="pdf-file-remove" onClick={e => { e.stopPropagation(); setFile(null); }}>✕</button>
              </div>
            ) : (
              <div className="pdf-dropzone-inner">
                <span className="pdf-dropzone-icon">📄</span>
                <p className="pdf-dropzone-title">Drop your document here</p>
                <p className="pdf-dropzone-sub">or click to browse. PDF, DOCX, TXT, MD, CSV, JSON, RTF, up to 10 MB</p>
              </div>
            )}
          </div>

          {file && (
            <div className="pdf-query-row">
              <input
                className="pdf-query-input"
                placeholder="Optional: ask a specific question about this document…"
                value={query}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter" && !loading) handleSubmit(e as any);
                }}
              />
              <p className="pdf-query-hint">Your question will be answered directly using this document's content.</p>
            </div>
          )}

          <button className="pdf-generate-btn" onClick={handleSubmit as any} disabled={loading || !file}>
            {loading ? <><span className="go-spinner" /> Working on it…</> : "✨ Generate Study Materials"}
          </button>
        </div>
      )}

      {listening && <p className="listening">🎤 Listening…</p>}
      {error && <p className="dashboard-error">{error}</p>}

      {loading && (
        <div className="dashboard-loading" role="status" aria-live="polite">
          <p className="loading-msg">Working on it…</p>
          {mode === "search" && (
            <>
              <div className="dashboard-skeleton" />
              <div className="dashboard-skeleton dashboard-skeleton--short" />
              <div className="dashboard-skeleton" />
            </>
          )}
          <button type="button" className="study-action-btn" onClick={handleCancel}>
            Cancel
          </button>
        </div>
      )}

      {response && !loading && (
        <StudyResponse data={response} onCopy={handleCopy} onSaveNote={handleSaveAsNote} onMakeFlashcards={handleMakeFlashcards} copied={copied} savingNote={savingNote} />
      )}
    </div>
  );
}