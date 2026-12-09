import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../src/ui/theme.css";
import { SidePanelApp } from "../../src/ui/SidePanelApp.tsx";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <SidePanelApp />
    </StrictMode>,
  );
}
