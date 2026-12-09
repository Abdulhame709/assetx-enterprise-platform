import { useCallback, useMemo, useState } from "react";
import { Alert, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { AppScreen, EmptyState, PageHeader, PrimaryButton, StatusBadge, colors } from "@/components/mobile-ui";
import { type CachedInventoryRecord, displayResult, isCounted } from "@/features/assetx/domain";
import { getStoredSnapshot, queueInventoryMutation } from "@/features/assetx/offline-store";

export default function CycleInventoryScreen() {
  const router = useRouter();
  const { cycleId } = useLocalSearchParams<{ cycleId: string }>();
  const [records, setRecords] = useState<CachedInventoryRecord[]>([]);
  const [cycleTitle, setCycleTitle] = useState("");
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [locationFilter, setLocationFilter] = useState<string | null>(null);
  const [uncountedOnly, setUncountedOnly] = useState(false);

  const refresh = useCallback(async () => {
    const snapshot = await getStoredSnapshot(String(cycleId));
    setRecords(snapshot?.records ?? []);
    setCycleTitle(snapshot ? `دورة جرد ${snapshot.cycle.year}` : "دورة غير محفوظة");
  }, [cycleId]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const counted = records.filter(isCounted).length;

  // Work locations are derived from the downloaded snapshot, so the location
  // filter keeps working with no connection.
  const locations = useMemo(() => {
    const seen = new Map<string, string>();
    for (const record of records) {
      if (record.expected_location_id) {
        seen.set(record.expected_location_id, record.expected_location_path ?? record.expected_location ?? "موقع غير محدد");
      }
    }
    return [...seen.entries()].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [records]);

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return records.filter((record) => {
      if (locationFilter && record.expected_location_id !== locationFilter) return false;
      if (uncountedOnly && isCounted(record)) return false;
      if (!normalized) return true;
      return `${record.asset_name} ${record.asset_code}`.toLowerCase().includes(normalized);
    });
  }, [query, records, locationFilter, uncountedOnly]);

  async function quickMatch(record: CachedInventoryRecord) {
    setBusyId(record.record_id);
    try {
      // "موجود هنا" means the asset was found where expected. Sending the
      // expected location is required, otherwise the server computes
      // "transferred" and flags a false location discrepancy.
      await queueInventoryMutation(String(cycleId), record.record_id, {
        actual_quantity: record.expected_quantity ?? 1,
        actual_location_id: record.expected_location_id,
      });
      await refresh();
    } catch {
      Alert.alert("تعذر حفظ النتيجة", "تأكد أن الدورة ما زالت محفوظة على هذا الهاتف ثم حاول مرة أخرى.");
    } finally {
      setBusyId(null);
    }
  }

  const filters = (
    <View style={styles.filters}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <Pressable accessibilityRole="button" accessibilityState={{ selected: locationFilter === null }} onPress={() => setLocationFilter(null)} style={[styles.chip, locationFilter === null && styles.chipActive]}>
          <Text style={[styles.chipText, locationFilter === null && styles.chipTextActive]}>كل المواقع</Text>
        </Pressable>
        {locations.map((location) => (
          <Pressable
            key={location.id}
            accessibilityRole="button"
            accessibilityLabel={location.label}
            accessibilityState={{ selected: locationFilter === location.id }}
            onPress={() => setLocationFilter(locationFilter === location.id ? null : location.id)}
            style={[styles.chip, locationFilter === location.id && styles.chipActive]}
          >
            <Text numberOfLines={1} style={[styles.chipText, locationFilter === location.id && styles.chipTextActive]}>{location.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <Pressable accessibilityRole="checkbox" accessibilityLabel="غير المجرّدة فقط" accessibilityState={{ checked: uncountedOnly }} onPress={() => setUncountedOnly((value) => !value)} style={[styles.toggle, uncountedOnly && styles.toggleActive]}>
        <MaterialIcons name={uncountedOnly ? "check-box" : "check-box-outline-blank"} size={19} color={uncountedOnly ? colors.blue : colors.muted} />
        <Text style={[styles.toggleText, uncountedOnly && styles.toggleTextActive]}>غير المجرّدة فقط</Text>
        <Text style={styles.toggleCount}>{filtered.length}/{records.length}</Text>
      </Pressable>
    </View>
  );

  return (
    <AppScreen>
      <PageHeader
        title={cycleTitle}
        subtitle={`${counted} من ${records.length} تم تسجيلها`}
        action={<Pressable accessibilityRole="button" accessibilityLabel="رجوع" onPress={() => router.back()} style={styles.back}><MaterialIcons name="arrow-forward" size={25} color="#FFFFFF" /></Pressable>}
      />
      <View style={styles.toolbar}>
        <TextInput accessibilityLabel="ابحث بالاسم أو كود الأصل" value={query} onChangeText={setQuery} style={styles.search} placeholder="ابحث بالاسم أو كود الأصل" placeholderTextColor="#94A3B8" textAlign="right" />
        <PrimaryButton title="مسح" icon="qr-code-scanner" onPress={() => router.push({ pathname: "/scanner", params: { cycleId: String(cycleId) } })} />
      </View>
      {filters}
      <FlatList
        data={filtered}
        contentContainerStyle={styles.list}
        keyExtractor={(item) => item.record_id}
        ListEmptyComponent={<EmptyState title="لا توجد سجلات مطابقة" detail="غيّر البحث أو المرشح، أو نزّل الدورة من جديد." />}
        renderItem={({ item }) => {
          const movedAway = isCounted(item) && item.actual_location_id && item.actual_location_id !== item.expected_location_id;
          return (
            <View style={styles.record}>
              <View style={styles.recordTop}>
                <StatusBadge
                  label={item.sync_state === "pending" ? "بانتظار المزامنة" : item.sync_state === "conflict" ? "يحتاج مراجعة" : displayResult(item.result)}
                  tone={item.sync_state === "pending" ? "amber" : item.sync_state === "conflict" ? "red" : isCounted(item) ? "green" : "gray"}
                />
                <Text style={styles.assetName}>{item.asset_name}</Text>
              </View>
              <Text style={styles.assetCode}>{item.asset_code || "بدون كود"}</Text>
              <Text style={styles.location}>المتوقع: {item.expected_location_path ?? item.expected_location ?? "موقع غير محدد"}</Text>
              {movedAway ? <Text style={styles.mismatchLocation}>المرصود: {item.actual_location ?? "موقع مختلف"}</Text> : null}
              <View style={styles.actions}>
                <Pressable accessibilityRole="button" accessibilityLabel={`تفاصيل ${item.asset_name}`} onPress={() => router.push(`/inventory/${cycleId}/record/${item.record_id}`)} style={styles.detailButton}>
                  <Text style={styles.detailText}>تفاصيل</Text>
                </Pressable>
                {!isCounted(item) ? (
                  <Pressable accessibilityRole="button" accessibilityLabel={`موجود هنا: ${item.asset_name}`} accessibilityState={{ disabled: busyId === item.record_id, busy: busyId === item.record_id }} disabled={busyId === item.record_id} onPress={() => void quickMatch(item)} style={busyId === item.record_id ? styles.matchDisabled : styles.matchButton}>
                    <MaterialIcons name="check" size={18} color="#FFFFFF" />
                    <Text style={styles.matchText}>موجود هنا</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          );
        }}
      />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  back: { padding: 8 },
  toolbar: { padding: 16, gap: 10, backgroundColor: "#FFFFFF", borderBottomWidth: 1, borderBottomColor: colors.border },
  search: { minHeight: 46, backgroundColor: "#F8FAFC", borderRadius: 12, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 13, color: colors.slate, writingDirection: "rtl" },
  filters: { backgroundColor: "#FFFFFF", borderBottomWidth: 1, borderBottomColor: colors.border, paddingBottom: 10 },
  chips: { paddingHorizontal: 16, paddingTop: 10, gap: 8 },
  chip: { maxWidth: 220, minHeight: 34, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: "#F8FAFC", paddingHorizontal: 13, alignItems: "center", justifyContent: "center" },
  chipActive: { borderColor: colors.blue, backgroundColor: colors.blueSoft },
  chipText: { color: colors.slate, fontWeight: "700", fontSize: 13, writingDirection: "rtl" },
  chipTextActive: { color: colors.blue },
  toggle: { marginHorizontal: 16, marginTop: 10, minHeight: 40, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: "#F8FAFC", paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 8 },
  toggleActive: { borderColor: colors.blue, backgroundColor: colors.blueSoft },
  toggleText: { flex: 1, color: colors.slate, fontWeight: "700", fontSize: 13, textAlign: "right", writingDirection: "rtl" },
  toggleTextActive: { color: colors.blue },
  toggleCount: { color: colors.muted, fontWeight: "800", fontSize: 12 },
  list: { padding: 16, gap: 12, flexGrow: 1 },
  record: { backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: colors.border, borderRadius: 15, padding: 14, gap: 7 },
  recordTop: { flexDirection: "row", justifyContent: "space-between", gap: 9 },
  assetName: { flex: 1, color: colors.slate, fontSize: 16, fontWeight: "900", textAlign: "right", writingDirection: "rtl" },
  assetCode: { color: colors.blue, fontWeight: "800", textAlign: "right" },
  location: { color: colors.muted, textAlign: "right", writingDirection: "rtl" },
  mismatchLocation: { color: "#B45309", fontWeight: "800", textAlign: "right", writingDirection: "rtl" },
  actions: { flexDirection: "row", gap: 9, marginTop: 3 },
  detailButton: { minHeight: 40, borderRadius: 11, borderWidth: 1, borderColor: "#BFDBFE", backgroundColor: "#EFF6FF", paddingHorizontal: 15, alignItems: "center", justifyContent: "center" },
  detailText: { color: colors.blue, fontWeight: "800", writingDirection: "rtl" },
  matchButton: { flex: 1, minHeight: 40, borderRadius: 11, backgroundColor: "#16A34A", flexDirection: "row", gap: 5, alignItems: "center", justifyContent: "center" },
  matchText: { color: "#FFFFFF", fontWeight: "800", writingDirection: "rtl" },
  matchDisabled: { flex: 1, minHeight: 40, borderRadius: 11, backgroundColor: "#16A34A", flexDirection: "row", gap: 5, alignItems: "center", justifyContent: "center", opacity: 0.55 },
});
