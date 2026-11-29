import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AttendanceRecordMenu, type AttendanceRecordMenuItem } from "./AttendanceRecordMenu";

const items: AttendanceRecordMenuItem[] = [{ id: "a", work_date: "2026-11-02" }, { id: "b", work_date: "2026-11-03" }];

function Harness({ onDelete }: { onDelete: (item: AttendanceRecordMenuItem) => void }) {
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  return <>{items.map((item, index) => <AttendanceRecordMenu key={item.id} item={item} index={index} total={items.length} activeMenuId={activeMenuId} pendingDeleteId={pendingDeleteId} deletingId={null} formatWorkDate={(value) => value} onToggle={(id) => { setPendingDeleteId(null); setActiveMenuId(activeMenuId === id ? null : id); }} onRequestDelete={setPendingDeleteId} onCancelDelete={() => setPendingDeleteId(null)} onEdit={() => undefined} onDelete={onDelete} />)}</>;
}

describe("AttendanceRecordMenu", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  afterEach(() => { root?.unmount(); document.querySelectorAll('[data-row-menu-popover]').forEach((menu) => menu.remove()); container?.remove(); });

  it("fires deletion from the delete action and keeps only one menu open", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const onDelete = vi.fn();
    act(() => root.render(<Harness onDelete={onDelete} />));

    const triggers = container.querySelectorAll<HTMLButtonElement>(".row-menu-button");
    act(() => triggers[0].click());
    expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1);
    act(() => triggers[1].click());
    expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1);
    expect(document.querySelector<HTMLElement>('[role="menu"]')).toBeTruthy();

    act(() => document.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click());
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith(items[1]);
  });
});
