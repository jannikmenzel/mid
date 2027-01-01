import "./lib/i18n";
import React from "react";
import ReactDOM from "react-dom/client";
import { MomentProvider, ToastProvider, trackInsets, trackKeyboard, trackLeaving } from "@mid/ui";
import App from "./App";
import { guardDrops } from "./lib/drop";
import "./lib/nonce";
import "./styles.css";

trackKeyboard();
trackInsets();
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

Promise.race([document.fonts.load('1em "Hedvig Letters Serif"'), new Promise((resolve) => setTimeout(resolve, 400))])
  .catch(() => {})
  .then(render);
