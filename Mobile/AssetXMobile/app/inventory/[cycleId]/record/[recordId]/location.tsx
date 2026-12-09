import { useCallback, useMemo, useRef, useState } from "react";
import { Alert, FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { AppScreen, EmptyState, PageHeader, PrimaryButton, StatusBadge, colors } from "@/components/mobile-ui";
import { getEmployees, getLocations, getStatuses } from "@/features/assetx/api";
import { buildConditionNotes, dominantCondition, parseConditionNotes, statusIdByName, type CachedInventoryRecord, type EmployeeOption, type LocationOption, friendlyError } from "@/features/assetx/domain";
import { getStoredSnapshot, queueInventoryMutation } from "@/features/assetx/offline-store";

export default function ActualLocationScreen() {
  const router = useRouter(); const { cycleId, recordId } = useLocalSearchParams<{ cycleId: string; recordId: string }>(); const [record, setRecord] = useState<CachedInventoryRecord | null>(null); const [locations, setLocations] = useState<LocationOption[]>([]); const [employees, setEmployees] = useState<EmployeeOption[]>([]); const [employeeId, setEmployeeId] = useState<string | null>(null); const seeded = useRef({ employee: false, location: false }); const [selected, setSelected] = useState<LocationOption | null>(null); const [query, setQuery] = useState(""); const [employeeQuery, setEmployeeQuery] = useState(""); const [tab, setTab] = useState<"location" | "employee">("location"); const [reason, setReason] = useState("تم العثور على الأصل في موقع مختلف أثناء الجرد الميداني."); const [loading, setLoading] = useState(true); const [submitting, setSubmitting] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const snapshot = await getStoredSnapshot(String(cycleId));
      const item = snapshot?.records.find((entry) => entry.record_id === String(recordId)) ?? null;
      setRecord(item);
      // المستلم المحفوظ سابقاً يُستعاد مرة واحدة فقط (وبمعرّفه، دون انتظار قائمة الموظفين) حتى لا يُمحى باختيار المستخدم عند العودة للشاشة.
      if (item && !seeded.current.employee) { seeded.current.employee = true; setEmployeeId(item.actual_employee_id ?? null); }
      const loaded = await getLocations();
      setLocations(loaded);
      if (item && !seeded.current.location) {
        seeded.current.location = true;
        const saved = item.actual_location_id && item.actual_location_id !== item.expected_location_id ? loaded.find((location) => location.id === item.actual_location_id) : null;
        if (saved) setSelected(saved);
      }
    } catch (error) { Alert.alert("تعذر تحميل المواقع", friendlyError(error)); } finally { setLoading(false); }
    try { setEmployees(await getEmployees()); } catch { /* الموظفون اختياريون — لا نعطل إنشاء النقل إن تعذر جلبهم */ }
  }, [cycleId, recordId]); useFocusEffect(useCallback(() => { void load(); }, [load]));
  const selectedEmployee = useMemo(() => employees.find((employee) => employee.id === employeeId) ?? null, [employees, employeeId]);
  const available = useMemo(() => { const text = query.trim().toLowerCase(); return locations.filter((location) => location.id !== record?.expected_location_id && (!text || `${location.full_path} ${location.name}`.toLowerCase().includes(text))); }, [locations, query, record?.expected_location_id]);
  const availableEmployees = useMemo(() => { const text = employeeQuery.trim().toLowerCase(); return employees.filter((employee) => !text || employee.name.toLowerCase().includes(text)); }, [employees, employeeQuery]);
  function confirmSubmit() {
    if (!record || !selected) return;
    Alert.alert(
      "تأكيد إنشاء اقتراح النقل",
      `من الموقع: ${record.expected_location_path ?? record.expected_location ?? "غير محدد"}\nإلى الموقع: ${selected.full_path}\nالسبب: ${reason.trim() || "اختلاف موقع ميداني"}\n\nبعد التأكيد: يُنشأ طلب نقل بحالة معلقة (pending) فقط. لن يتغير موقع الأصل الرئيسي — يبقى الاعتماد والنقل الفعلي عبر منصة AssetX Web من قِبل الشخص المختص.`,
      [
        { text: "إلغاء", style: "cancel" },
        { text: "تأكيد وإنشاء الاقتراح", onPress: () => void submit() },
      ],
    );
  }
  async function resolveTargetStatusId(): Promise<string | null> {
    if (!record) return null;
    if (record.actual_status_id) return record.actual_status_id;
    const parsed = parseConditionNotes(record.notes);
    const dominant = dominantCondition(parsed.counts);
    if (!dominant) return null;
    try { return statusIdByName(await getStatuses(), dominant); } catch { return null; }
  }
  async function submit() {
    if (!record || !selected) return;
    setSubmitting(true);
    try {
      const notes = `${reason.trim() || "اختلاف موقع ميداني"}\nالموقع الفعلي: ${selected.full_path}`;
      const breakdown = buildConditionNotes(parseConditionNotes(record.notes).counts);
      const recordNotes = breakdown ? `${notes}\n${breakdown}` : notes;
      const toStatusId = await resolveTargetStatusId();
      // The count and its transfer proposal travel together in the offline
      // queue. The server creates the linked pending movement on sync, so this
      // works with no connection and never moves the asset automatically.
      await queueInventoryMutation(String(cycleId), record.record_id, {
        actual_quantity: record.actual_quantity ?? record.expected_quantity ?? 1,
        actual_location_id: selected.id,
        actual_employee_id: employeeId,
        actual_status_id: toStatusId,
        notes: recordNotes,
        propose_transfer: true,
        transfer_reason: reason.trim() || "اختلاف موقع ميداني",
      });
      Alert.alert(
        "تم حفظ اقتراح النقل",
        `سيُنشأ طلب نقل بحالة معلقة عند مزامنة هذا الجهاز.\nالمستلم: ${selectedEmployee?.name ?? (employeeId ? "محفوظ مسبقاً" : "لم يُحدد")}\n\nالاعتماد عبر AssetX Web فقط — لم يتغير موقع الأصل تلقائياً.`,
        [{ text: "حسناً", onPress: () => router.back() }],
      );
    } catch (error) {
      Alert.alert("تعذر حفظ الاقتراح", friendlyError(error));
    } finally {
      setSubmitting(false);
    }
  }
  const isLocationTab = tab === "location";
  const tabs = <View style={styles.tabs}><Pressable accessibilityRole="tab" accessibilityState={{ selected: isLocationTab }} onPress={() => setTab("location")} style={[styles.tab, isLocationTab && styles.tabActive]}><Text style={[styles.tabText, isLocationTab && styles.tabTextActive]} numberOfLines={1}>{selected ? `الموقع: ${selected.name}` : "الموقع الفعلي"}</Text></Pressable><Pressable accessibilityRole="tab" accessibilityState={{ selected: !isLocationTab }} onPress={() => setTab("employee")} style={[styles.tab, !isLocationTab && styles.tabActive]}><Text style={[styles.tabText, !isLocationTab && styles.tabTextActive]} numberOfLines={1}>{selectedEmployee ? `المستلم: ${selectedEmployee.name}` : employeeId ? "المستلم: محفوظ" : "المستلم (اختياري)"}</Text></Pressable></View>;
  const locationList = <FlatList key="locations" data={available} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list} keyExtractor={(item) => item.id} ListEmptyComponent={<EmptyState icon="location-off" title={loading ? "يجري تحميل المواقع" : "لا توجد مواقع مطابقة"} detail="تحقق من اتصال Backend أو غيّر عبارة البحث." />} renderItem={({ item }) => <Pressable accessibilityRole="radio" accessibilityLabel={item.full_path} accessibilityState={{ checked: selected?.id === item.id }} onPress={() => setSelected(item)} style={({ pressed }) => [styles.row, selected?.id === item.id && styles.rowSelected, pressed && styles.pressed]}><MaterialIcons name={selected?.id === item.id ? "radio-button-checked" : "radio-button-unchecked"} color={selected?.id === item.id ? colors.blue : colors.muted} size={23} /><View style={styles.rowText}><Text style={styles.rowTitle}>{item.full_path}</Text><Text style={styles.rowDetail}>{item.name}</Text></View></Pressable>} />;
  const employeeList = <FlatList key="employees" data={availableEmployees} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list} keyExtractor={(item) => item.id} ListHeaderComponent={employeeId ? <Pressable accessibilityRole="button" accessibilityLabel="إلغاء اختيار المستلم" onPress={() => setEmployeeId(null)} style={styles.clearRow}><MaterialIcons name="close" size={18} color={colors.blue} /><Text style={styles.clearText}>إلغاء اختيار المستلم{selectedEmployee ? ` (${selectedEmployee.name})` : ""}</Text></Pressable> : null} ListEmptyComponent={<EmptyState icon="person-off" title={employees.length ? "لا يوجد موظفون مطابقون" : "لا توجد قائمة موظفين"} detail={employees.length ? "غيّر عبارة البحث." : "المستلم اختياري، يمكنك إنشاء الاقتراح بدونه."} />} renderItem={({ item }) => <Pressable accessibilityRole="radio" accessibilityLabel={item.name} accessibilityState={{ checked: employeeId === item.id }} onPress={() => setEmployeeId(employeeId === item.id ? null : item.id)} style={({ pressed }) => [styles.row, employeeId === item.id && styles.rowSelected, pressed && styles.pressed]}><MaterialIcons name={employeeId === item.id ? "radio-button-checked" : "radio-button-unchecked"} color={employeeId === item.id ? colors.blue : colors.muted} size={23} /><View style={styles.rowText}><Text style={styles.rowTitle}>{item.name}</Text></View></Pressable>} />;
  return <AppScreen><PageHeader title="تحديد الموقع الفعلي" subtitle="إنشاء اقتراح نقل بانتظار الاعتماد" action={<Pressable accessibilityRole="button" accessibilityLabel="رجوع" onPress={() => router.back()} style={styles.back}><MaterialIcons name="arrow-forward" size={25} color="#FFFFFF" /></Pressable>} /><View style={styles.top}><StatusBadge label={record?.expected_location_path ?? record?.expected_location ?? "الموقع المتوقع غير محدد"} tone="blue" />{tabs}{isLocationTab ? <TextInput accessibilityLabel="ابحث في المواقع" value={query} onChangeText={setQuery} placeholder="ابحث في المواقع" placeholderTextColor="#94A3B8" style={styles.search} textAlign="right" /> : <TextInput accessibilityLabel="ابحث عن موظف" value={employeeQuery} onChangeText={setEmployeeQuery} placeholder="ابحث عن موظف (المستلم)" placeholderTextColor="#94A3B8" style={styles.search} textAlign="right" />}<TextInput accessibilityLabel="سبب اختلاف الموقع" value={reason} onChangeText={setReason} placeholder="سبب اختلاف الموقع" placeholderTextColor="#94A3B8" style={styles.reason} multiline textAlign="right" /></View>{isLocationTab ? locationList : employeeList}<View style={styles.bottom}><PrimaryButton title="إنشاء اقتراح نقل" icon="swap-horiz" loading={submitting} disabled={!selected || !record || submitting} onPress={confirmSubmit} /></View></AppScreen>;
}
const styles = StyleSheet.create({ back: { padding: 8 }, top: { padding: 16, gap: 10, backgroundColor: "#FFFFFF", borderBottomWidth: 1, borderBottomColor: colors.border }, search: { minHeight: 46, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 13, color: colors.slate, writingDirection: "rtl" }, reason: { minHeight: 68, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, color: colors.slate, textAlignVertical: "top", writingDirection: "rtl" }, list: { padding: 16, gap: 10, paddingBottom: 88, flexGrow: 1 }, row: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: "#FFFFFF" }, rowSelected: { borderColor: colors.blue, backgroundColor: colors.blueSoft }, rowText: { flex: 1, alignItems: "flex-end" }, rowTitle: { color: colors.slate, textAlign: "right", fontWeight: "800", writingDirection: "rtl" }, rowDetail: { color: colors.muted, textAlign: "right", marginTop: 3, writingDirection: "rtl" }, pressed: { opacity: 0.8 }, bottom: { position: "absolute", left: 16, right: 16, bottom: 16 }, tabs: { flexDirection: "row", gap: 8 }, tab: { flex: 1, minHeight: 42, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: "#FFFFFF", paddingHorizontal: 10, alignItems: "center", justifyContent: "center" }, tabActive: { borderColor: colors.blue, backgroundColor: colors.blueSoft }, tabText: { color: colors.slate, fontWeight: "700", fontSize: 13, writingDirection: "rtl" }, tabTextActive: { color: colors.blue }, clearRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 8 }, clearText: { color: colors.blue, fontWeight: "700", writingDirection: "rtl" } });
