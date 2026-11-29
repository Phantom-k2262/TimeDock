export type ExportSelectionUser = {
  id: string;
  formats: string[];
  disabled: boolean;
  suspended: boolean;
  role: string;
};

export type ExportSelection = Record<string, string[]>;

export function initialExportSelection(users: ExportSelectionUser[]): ExportSelection {
  return Object.fromEntries(users.map((user) => [
    user.id,
    !user.disabled && !user.suspended && ["member", "verifier"].includes(user.role) ? [...user.formats] : [],
  ]));
}

export function allExportSelection(users: ExportSelectionUser[], selected: boolean): ExportSelection {
  return Object.fromEntries(users.map((user) => [
    user.id,
    selected && !user.disabled && !user.suspended ? [...user.formats] : [],
  ]));
}

export function restoreExportSelection(users: ExportSelectionUser[], initial: ExportSelection): ExportSelection {
  return Object.fromEntries(users.map((user) => [user.id, [...(initial[user.id] ?? [])]]));
}
