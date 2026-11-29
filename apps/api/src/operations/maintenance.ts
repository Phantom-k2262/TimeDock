export type MaintenanceStatus = "scheduled" | "running" | "completed" | "cancelled";
export type MaintenanceRow = {
  id: string;
  name: string;
  starts_at: string;
  ends_at: string;
  message: string;
  auto_announce: number;
  status: MaintenanceStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
};

export function effectiveMaintenanceStatus(row: Pick<MaintenanceRow, "status" | "starts_at" | "ends_at">, now = new Date()): MaintenanceStatus {
  if (row.status === "cancelled" || row.status === "completed") return row.status;
  const current = now.getTime();
  if (current < new Date(row.starts_at).getTime()) return "scheduled";
  if (current < new Date(row.ends_at).getTime()) return "running";
  return "completed";
}

export async function getActiveMaintenance(db: D1Database, now = new Date()): Promise<(MaintenanceRow & { effective_status: MaintenanceStatus }) | null> {
  const row = await db.prepare("SELECT * FROM maintenance_schedules WHERE status IN ('scheduled','running') AND starts_at <= ?1 AND ends_at > ?1 ORDER BY starts_at LIMIT 1").bind(now.toISOString()).first<MaintenanceRow>();
  return row ? { ...row, effective_status: effectiveMaintenanceStatus(row, now) } : null;
}

export function publicMaintenance(row: MaintenanceRow & { effective_status?: MaintenanceStatus }) {
  return { id: row.id, name: row.name, message: row.message, startsAt: row.starts_at, endsAt: row.ends_at, status: row.effective_status ?? row.status };
}
