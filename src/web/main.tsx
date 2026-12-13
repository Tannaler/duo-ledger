import { createRoot } from "react-dom/client";
import { LedgerPage } from "./LedgerPage";
import { ToastProvider } from "./ui";
import "./style.css";

createRoot(document.getElementById("root")!).render(
  <ToastProvider>
    <LedgerPage />
  </ToastProvider>
);
