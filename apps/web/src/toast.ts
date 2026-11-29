export type ToastKind = "success" | "error" | "warning" | "info";
export type ToastPayload = { kind: ToastKind; message: string };
export const toastEventName = "timedock:toast";
export function notify(kind: ToastKind, message: string) {
  window.dispatchEvent(new CustomEvent<ToastPayload>(toastEventName, { detail: { kind, message } }));
}
export const toast = {
  success: (message: string) => notify("success", message),
  error: (message: string) => notify("error", message),
  warning: (message: string) => notify("warning", message),
  info: (message: string) => notify("info", message),
};
