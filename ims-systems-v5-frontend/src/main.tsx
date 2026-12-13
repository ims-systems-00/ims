import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { AppProviders } from "./providers";
import { ErrorBoundary } from "@/shared/components/error-boundary";
import "./index.css";

// Open the native picker when clicking anywhere on a date/time input, not just the icon.
const PICKER_TYPES = new Set(["date", "datetime-local", "month", "week", "time"]);
document.addEventListener("click", (event) => {
  const el = event.target;
  if (
    el instanceof HTMLInputElement &&
    PICKER_TYPES.has(el.type) &&
    !el.disabled &&
    !el.readOnly
  ) {
    try {
      el.showPicker?.();
    } catch {
      /* picker already open or unsupported */
    }
  }
});

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element #root not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <ErrorBoundary
      fallback={
        <div
          style={{
            fontFamily: "system-ui, sans-serif",
            padding: "2rem",
            maxWidth: "32rem",
            margin: "4rem auto",
          }}
        >
          <h1 style={{ fontSize: "1.25rem", marginBottom: "0.5rem" }}>
            Something went wrong
          </h1>
          <p style={{ color: "#555", marginBottom: "1rem" }}>
            The page crashed while rendering. Reload to continue. If this keeps
            happening on a document editor, confirm OnlyOffice is running.
          </p>
          <button type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      }
    >
      <AppProviders>
        <App />
      </AppProviders>
    </ErrorBoundary>
  </StrictMode>
);
