export type CycleStatus = "new" | "in_progress" | "closed";
export type InventoryResult = "matched" | "deficit" | "surplus" | "transferred" | "missing" | "not_inventoried";
export type OfflineSyncState = "synced" | "pending" | "conflict";
export type OfflineMutationMode = "record" | "update";

export interface AssetXUser { id: string; username: string; tenant_id: string; }
export interface AuthTokens { accessToken: string; refreshToken: string; }
export interface InventoryCycle { id: string; year: number; status: CycleStatus; start_date: string | null; end_date: string | null; created_at: string; }
export interface LocationOption { id: string; name: string; full_path: string; parent_id: string | null; level_number: number; is_active: boolean; }
export interface AssetStatusOption { id: string; name: string; color: string | null; }
/** موظف مختصر للعرض الميداني — لا يتضمن البريد/الهاتف (حماية بيانات PII). */
export interface EmployeeOption { id: string; name: string; department: string | null; is_active: boolean; }
/** تفصيل كمية حسب الحالة — يُحفظ منسقاً داخل حقل الملاحظات (بدون تغيير قاعدة البيانات). */
export interface ConditionCountInput { statusName: string; quantity: number | null; }
export interface MobileInventorySnapshotRecord {
  record_id: string; asset_id: string; asset_code: string; asset_name: string;
  expected_location_id: string | null; expected_location: string | null; expected_location_path: string | null;
  actual_location_id: string | null; actual_location: string | null; expected_quantity: number | null; actual_quantity: number | null;
  expected_status_id: string | null; actual_status_id: string | null; expected_employee_id: string | null; actual_employee_id: string | null;
  result: InventoryResult; inventory_date: string | null; notes: string | null; is_verified: boolean; updated_at: string | null;
}
export interface MobileInventorySnapshot { cycle: InventoryCycle; records: MobileInventorySnapshotRecord[]; }
export interface RecordCountInput { actual_quantity: number | null; actual_location_id?: string | null; actual_status_id?: string | null; actual_employee_id?: string | null; notes?: string | null; /** Field confirmation: ask the server to create a linked pending transfer proposal. */ propose_transfer?: boolean; transfer_reason?: string | null; }
export interface CachedInventoryRecord extends MobileInventorySnapshotRecord { sync_state: OfflineSyncState; local_updated_at: string | null; }
export interface StoredInventorySnapshot { cycle: InventoryCycle; cycle_id: string; downloaded_at: string; records: CachedInventoryRecord[]; }
export interface PendingInventoryMutation { id: string; cycle_id: string; record_id: string; asset_id: string; mode: OfflineMutationMode; payload: RecordCountInput; base_updated_at: string | null; queued_at: string; attempts: number; last_error?: string | null; }
export interface InventorySyncResult { mutation_id: string; record_id: string; status: "synced" | "conflict" | "error"; updated_at?: string; code?: string; }

export class AssetXApiError extends Error {
  constructor(message: string, readonly status?: number) { super(message); this.name = "AssetXApiError"; }
}

export function isCounted(record: MobileInventorySnapshotRecord): boolean { return record.inventory_date !== null || record.actual_quantity !== null; }
/** أسماء الحالات المخزنة في سطر التفصيل: القديمة بالإنجليزية والجديدة بالعربية.
 *  تُوحَّد إلى الاسم العربي المستخدم في خادم AssetX قبل المطابقة أو الحفظ. */
const CONDITION_CANONICAL: Record<string, string> = {
  new: "جديد", "جديد": "جديد",
  "needs maintenance": "يحتاج صيانة", "يحتاج صيانة": "يحتاج صيانة",
  damaged: "تالف", "تالف": "تالف",
};
export function canonicalConditionName(name: string): string {
  return CONDITION_CANONICAL[name.trim().toLowerCase()] ?? name.trim();
}
export function displayCycleStatus(status: CycleStatus): string { return status === "new" ? "جديدة" : status === "in_progress" ? "قيد التنفيذ" : "مغلقة"; }
export function displayResult(result: InventoryResult): string {
  return { matched: "متطابق", deficit: "عجز", surplus: "زيادة", transferred: "موقع مختلف", missing: "مفقود", not_inventoried: "بانتظار الجرد" }[result];
}
/** يبني نص التفصيل المرتب (مثال: "تفصيل الحالة: جديد:5 | يحتاج صيانة:3 | تالف:1") من الخانات المدخلة. */
export function buildConditionNotes(counts: ConditionCountInput[]): string | null {
  const parts = counts
    .map((count) => ({ name: count.statusName.trim(), qty: count.quantity }))
    .filter((item) => item.name && Number.isFinite(item.qty as number) && (item.qty as number) > 0)
    .map((item) => `${item.name}:${item.qty}`);
  return parts.length ? `تفصيل الحالة: ${parts.join(" | ")}` : null;
}

/** يسترجع التفصيل من الملاحظات المحفوظة ويعيد الخانات + الملاحظة الأصلية بدون سطر التفصيل. */
export function parseConditionNotes(notes: string | null | undefined): { counts: ConditionCountInput[]; restNotes: string | null } {
  if (!notes) return { counts: [], restNotes: null };
  const match = notes.match(/تفصيل الحالة:\s*([^\n]*)/);
  if (!match) return { counts: [], restNotes: notes.trim() || null };
  const counts = match[1].split("|").map((part) => part.trim()).filter(Boolean).map((part) => {
    const [name, rawQty] = part.split(":").map((value) => value.trim());
    const quantity = Number(rawQty);
    return { statusName: name ?? "", quantity: Number.isFinite(quantity) ? quantity : null };
  });
  const restNotes = notes.replace(match[0], "").trim() || null;
  return { counts, restNotes };
}

/** يحدد الحالة الرئيسية من التفصيل (الأكثر عدداً) وتُعاد باسمها إن لم يكن هناك تفصيل. */
export function dominantCondition(counts: ConditionCountInput[]): string | null {
  const filtered = counts
    .map((count) => ({ name: count.statusName.trim(), qty: count.quantity ?? 0 }))
    .filter((item) => item.name && item.qty > 0)
    .sort((a, b) => b.qty - a.qty);
  return filtered[0]?.name ?? null;
}

/** يطابق اسم الحالة مع قائمة حالات الخادم ويعيد معرفها ليرسل مع المزامنة. */
export function statusIdByName(statuses: AssetStatusOption[], name: string | null): string | null {
  if (!name) return null;
  const normalized = canonicalConditionName(name).toLowerCase();
  return statuses.find((item) => canonicalConditionName(item.name).toLowerCase() === normalized)?.id ?? null;
}

export function friendlyError(error: unknown): string {
  const raw = error instanceof Error ? error.message : "REQUEST_FAILED";
  return ({
    BACKEND_URL_REQUIRED: "أدخل رابط Backend أولاً.", INVALID_BACKEND_URL: "رابط Backend غير صحيح. ابدأه بـ http:// أو https://.",
    INVALID_CREDENTIALS: "اسم المستخدم أو كلمة المرور غير صحيحين.", SESSION_REVOKED: "انتهت الجلسة. سجل الدخول مرة أخرى.",
    SYNC_CONFLICT: "حدث تعارض لأن هذا السجل عُدّل من جهاز آخر.", CYCLE_CLOSED: "هذه الدورة مغلقة ولا يمكن تعديلها.",
    NETWORK_REQUEST_FAILED: "تعذر الاتصال بالخادم. احفظ العمل ثم حاول المزامنة لاحقاً.",
    SAME_LOCATION: "الموقع الفعلي يطابق الموقع المسجل للأصل، لذلك لا يلزم اقتراح نقل.",
    DUPLICATE_PENDING: "يوجد اقتراح نقل معلق لهذا الأصل بالفعل.",
    FORBIDDEN: "ليس لدى هذا الحساب صلاحية إنشاء اقتراح نقل.",
  } as Record<string, string>)[raw] ?? "تعذر إكمال العملية. تحقق من الاتصال ثم أعد المحاولة.";
}
