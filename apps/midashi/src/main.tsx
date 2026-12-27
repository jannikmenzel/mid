import "./lib/i18n";
import React from "react";
import ReactDOM from "react-dom/client";
import { MomentProvider, ToastProvider, trackInsets, trackKeyboard } from "@mid/ui";
import App from "./App";
import { guardDrops } from "./lib/drop";
import { loadIcons } from "./lib/icons";
import { trackLeaving } from "./lib/leave";
import { trackViewport } from "./lib/viewport";
import "./styles.css";

trackKeyboard();
trackInsets();
trackViewport();
guardDrops();
trackLeaving();

const render = () =>
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <ToastProvider>
        <MomentProvider>
          <App />
        </MomentProvider>
      </ToastProvider>
    </React.StrictMode>,
  );

Promise.race([Promise.all([document.fonts.load('1em "Hedvig Letters Serif"'), loadIcons()]), new Promise((resolve) => setTimeout(resolve, 400))])
  .catch(() => {})
  .then(render);
