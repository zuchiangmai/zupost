import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../src/ui/theme.css";
import "../../src/ui/asset-grid.css";
import "../../src/ui/edition-picker.css";
import { StudioApp } from "../../src/ui/StudioApp.tsx";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <StudioApp />
    </StrictMode>,
  );
}
