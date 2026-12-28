import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

// Each page loads only its own code.
const Page = /^\/catalog(\/|$)/.test(location.pathname) ? (await import("./catalog.tsx")).CatalogPages : (await import("./app.tsx")).App;
createRoot(document.getElementById("root")!).render(<StrictMode><Page /></StrictMode>);
