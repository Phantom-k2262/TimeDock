import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";

export type AttendanceRecordMenuItem = {
  id: string;
  work_date: string;
};

type Props<T extends AttendanceRecordMenuItem> = {
  item: T;
  index: number;
  total: number;
  activeMenuId: string | null;
  pendingDeleteId: string | null;
  deletingId: string | null;
  formatWorkDate: (value: string) => string;
  onToggle: (id: string) => void;
  onRequestDelete: (id: string) => void;
  onCancelDelete: () => void;
  onEdit: (item: T) => void;
  onDelete: (item: T) => void | Promise<void>;
};

export function AttendanceRecordMenu<T extends AttendanceRecordMenuItem>({ item, index, total, activeMenuId, pendingDeleteId, deletingId, formatWorkDate, onToggle, onRequestDelete, onCancelDelete, onEdit, onDelete }: Props<T>) {
  const stop = (event: MouseEvent) => event.stopPropagation();
  const isOpen = activeMenuId === item.id;
  const isConfirming = pendingDeleteId === item.id;
  const isDeleting = deletingId === item.id;
  const anchorRef = useRef<HTMLSpanElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!isOpen) {
      setPosition(null);
      return;
    }
    const updatePosition = () => {
      const anchor = anchorRef.current?.getBoundingClientRect();
      if (!anchor) return;
      const menu = popoverRef.current?.getBoundingClientRect();
      const width = Math.min(menu?.width || 180, window.innerWidth - 16);
      const height = menu?.height || (isConfirming ? 170 : 100);
      const gap = 6;
      const openAbove = anchor.bottom + height + gap > window.innerHeight && anchor.top - height - gap >= 8;
      const top = Math.max(8, openAbove ? anchor.top - height - gap : anchor.bottom + gap);
      const left = Math.min(Math.max(8, anchor.right - width), window.innerWidth - width - 8);
      setPosition({ top, left });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [isOpen, isConfirming]);

  void index;
  void total;

  const popover = isOpen ? <div ref={popoverRef} className="row-menu-popover" data-row-menu-popover data-menu-id={item.id} role="menu" style={position ? { top: position.top, left: position.left } : { top: 0, left: 0, visibility: "hidden" }}>
    {isConfirming
      ? <div className="row-menu-confirm">
          <strong>{formatWorkDate(item.work_date)}</strong>
          <span>この勤務実績を削除しますか？</span>
          <div>
            <button type="button" className="secondary-button" onClick={(event) => { stop(event); onCancelDelete(); }} disabled={isDeleting}>キャンセル</button>
            <button type="button" className="danger-button" onClick={(event) => { stop(event); void onDelete(item); }} disabled={isDeleting}>{isDeleting ? "削除中…" : "削除する"}</button>
          </div>
        </div>
      : <button type="button" className="danger-button" role="menuitem" onClick={(event) => { stop(event); void onDelete(item); }} disabled={isDeleting}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3" /></svg>削除
        </button>}
    {!isConfirming && <button type="button" className="secondary-button" role="menuitem" onClick={(event) => { stop(event); onEdit(item); }} disabled={isDeleting}>編集</button>}
  </div> : null;

  return <>
    <span ref={anchorRef} className="attendance-row-menu" data-attendance-menu data-menu-id={item.id}>
    <button type="button" className="row-menu-button" aria-label={`${item.work_date}の操作`} aria-expanded={isOpen} onClick={(event) => { stop(event); onToggle(item.id); }}>
      <span aria-hidden="true">⋮</span>
    </button>
    </span>
    {popover && createPortal(popover, document.body)}
  </>;
}
