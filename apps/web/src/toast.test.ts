import { describe, expect, it } from "vitest";
import { toast, toastEventName } from "./toast";

describe("toast service", () => {
  it("publishes a typed notification event", () => {
    let detail: unknown;
    const listener = (event: Event) => { detail = (event as CustomEvent).detail; };
    window.addEventListener(toastEventName, listener);
    toast.success("保存しました");
    window.removeEventListener(toastEventName, listener);
    expect(detail).toEqual({ kind: "success", message: "保存しました" });
  });
});
