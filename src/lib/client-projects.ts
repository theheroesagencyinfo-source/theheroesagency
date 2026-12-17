import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

export type Order = Database["public"]["Tables"]["package_orders"]["Row"];
export type Task = Database["public"]["Tables"]["project_tasks"]["Row"];
export type Item = Database["public"]["Tables"]["project_items"]["Row"];

export const money = (n: number) => `$${n.toLocaleString("en-US")}`;
export const invoiceNo = (o: Pick<Order, "invoice_number">) => `THA-${String(o.invoice_number).padStart(4, "0")}`;
export const invoiceReady = (o: Pick<Order, "status">) => o.status !== "new";

/** Signed file links expire quickly so a copied link stops working soon after access is removed. */
export const SIGNED_URL_SECONDS = 60;

/** Opens a private project file through a fresh, short-lived link. */
export async function openProjectFile(path: string) {
  const tab = window.open("", "_blank");
  const { data } = await supabase.storage.from("project-files").createSignedUrl(path, SIGNED_URL_SECONDS);
  if (tab && data?.signedUrl) { tab.opener = null; tab.location.href = data.signedUrl; } else tab?.close();
}

export async function loadProject(id: string) {
  const [o, t, i] = await Promise.all([
    supabase.from("package_orders").select("*").eq("id", id).maybeSingle(),
    supabase.from("project_tasks").select("*").eq("order_id", id).order("created_at"),
    supabase.from("project_items").select("*").eq("order_id", id).order("created_at", { ascending: false }),
  ]);
  const items = i.data ?? [];
  const paths = items.filter(x => x.kind === "wireframe" && x.url && !/^https?:/.test(x.url)).map(x => x.url!);
  const signed: Record<string, string> = {};
  if (paths.length) {
    const { data } = await supabase.storage.from("project-files").createSignedUrls(paths, SIGNED_URL_SECONDS);
    for (const s of data ?? []) if (s.path && s.signedUrl) signed[s.path] = s.signedUrl;
  }
  return { order: o.data, tasks: t.data ?? [], items: items.map(x => ({ ...x, src: x.url ? signed[x.url] ?? x.url : null })) };
}

/** Signed URLs for project covers, keyed by order id. */
export async function coverUrls(orders: Pick<Order, "id" | "cover_path">[]) {
  const paths = orders.flatMap(o => o.cover_path ? [o.cover_path] : []);
  const out: Record<string, string> = {};
  if (!paths.length) return out;
  const { data } = await supabase.storage.from("project-files").createSignedUrls(paths, SIGNED_URL_SECONDS);
  for (const o of orders) { const s = data?.find(d => d.path === o.cover_path); if (s?.signedUrl) out[o.id] = s.signedUrl; }
  return out;
}
