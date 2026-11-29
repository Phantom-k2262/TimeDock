export const primaryNavigation = [
  { path: "/dashboard", label: "ダッシュボード" },
  { path: "/attendance", label: "勤怠入力" },
] as const;

export function shouldRedirectToDashboard(path: string) {
  return path === "/" || path === "/documents";
}
