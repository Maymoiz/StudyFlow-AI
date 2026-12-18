import { lazy, Suspense } from "react";
import { Routes, Route, useLocation } from "react-router-dom";
import Navbar from "./components/layout/Navbar";
import ProtectedRoute from "./auth/ProtectedRoute";
import XPPopup from "./components/XPPopup";
import PomodoroWidget from "./components/PomodoroWidget";
import ChatWidget from "./components/ChatWidget";
import { PomodoroProvider } from "./hooks/usePomodoro";
import { ChatWidgetProvider } from "./context/ChatWidgetContext";
import ErrorBoundary from "./components/ErrorBoundary";

const Dashboard = lazy(() => import("./components/Dashboard"));
const Subjects = lazy(() => import("./pages/Subjects"));
const Notes = lazy(() => import("./pages/Notes"));
const Login = lazy(() => import("./pages/Login"));
const Signup = lazy(() => import("./pages/Signup"));
const Profile = lazy(() => import("./pages/Profile"));
const Progress = lazy(() => import("./pages/Progress"));
const Flashcards = lazy(() => import("./pages/flashcards"));
const Timer = lazy(() => import("./pages/Timer"));
const StudyPlan = lazy(() => import("./pages/StudyPlan"));

function PageLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      style={{ padding: "48px 24px", textAlign: "center", color: "var(--text-3)" }}
    >
      Loading...
    </div>
  );
}

function App() {
  const location = useLocation();
  return (
    <PomodoroProvider>
      <ChatWidgetProvider>
        <Navbar />
        <XPPopup />
        <PomodoroWidget />
        <ChatWidget />
        <ErrorBoundary key={location.pathname}>
          <Suspense fallback={<PageLoading />}>
            <Routes>
              <Route path="/" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
              <Route path="/subjects" element={<ProtectedRoute><Subjects /></ProtectedRoute>} />
              <Route path="/notes" element={<ProtectedRoute><Notes /></ProtectedRoute>} />
              <Route path="/progress" element={<ProtectedRoute><Progress /></ProtectedRoute>} />
              <Route path="/flashcards" element={<ProtectedRoute><Flashcards /></ProtectedRoute>} />
              <Route path="/timer" element={<ProtectedRoute><Timer /></ProtectedRoute>} />
              <Route path="/studyplan" element={<ProtectedRoute><StudyPlan /></ProtectedRoute>} />
              <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
              <Route path="/login" element={<Login />} />
              <Route path="/signup" element={<Signup />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </ChatWidgetProvider>
    </PomodoroProvider>
  );
}

export default App;