// Printing from the browser: the pages go into a hidden frame and the browser's own print window opens on it.
// Nothing is uploaded or sent. Installed phone apps can't print; callers say so (CAN_PRINT).
import { Platform } from "react-native";

export const CAN_PRINT = Platform.OS === "web" && typeof document !== "undefined";

export function printHtml(html: string): Promise<void> {
  if (!CAN_PRINT) return Promise.reject(new Error("Printing works in a browser, at acqdesk.app."));
  return new Promise((done, fail) => {
    const old = document.getElementById("acq-print");
    if (old) old.remove();
    const f = document.createElement("iframe");
    f.id = "acq-print";
    f.setAttribute("aria-hidden", "true");
    f.tabIndex = -1;
    f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
    f.onload = () => {
      try {
        f.contentWindow!.focus();
        f.contentWindow!.print();
        done();
      } catch {
        fail(new Error("Your browser wouldn't open its print window. Try another browser."));
      }
    };
    f.srcdoc = html;
    document.body.appendChild(f);
  });
}
