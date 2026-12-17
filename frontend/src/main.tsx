import { createRoot } from "react-dom/client";
import "./styles/globals.css";
import "./styles/preview-content.css";
import App from "./App";
import PreviewWindowApp from "./PreviewWindowApp";
import { hydrateCachedPreferences } from "./state";

hydrateCachedPreferences();

const params = new URLSearchParams(window.location.search);
const isPreviewWindow = params.get("window") === "preview";
const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("SessionAtlas root element is missing");
}

createRoot(rootElement).render(isPreviewWindow ? <PreviewWindowApp /> : <App />);
