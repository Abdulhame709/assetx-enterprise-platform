import { describe, expect, it } from "vitest";
import { buildConditionNotes, canonicalConditionName, dominantCondition, parseConditionNotes, statusIdByName } from "../features/assetx/domain";

describe("AssetX Mobile condition breakdown (notes-only, no DB change)", () => {
  it("builds a structured notes line with the Arabic server status names", () => {
    expect(buildConditionNotes([
      { statusName: "جديد", quantity: 5 },
      { statusName: "يحتاج صيانة", quantity: 3 },
      { statusName: "تالف", quantity: 1 },
    ])).toBe("تفصيل الحالة: جديد:5 | يحتاج صيانة:3 | تالف:1");
  });

  it("returns null when no positive counts are present", () => {
    expect(buildConditionNotes([{ statusName: "جديد", quantity: 0 }, { statusName: "تالف", quantity: null }])).toBeNull();
  });

  it("picks the dominant condition by largest quantity", () => {
    expect(dominantCondition([
      { statusName: "جديد", quantity: 5 },
      { statusName: "يحتاج صيانة", quantity: 3 },
      { statusName: "تالف", quantity: 1 },
    ])).toBe("جديد");
  });

  it("unifies legacy English names with the current Arabic names", () => {
    expect(canonicalConditionName("Needs Maintenance")).toBe("يحتاج صيانة");
    expect(canonicalConditionName("تالف")).toBe("تالف");
    expect(canonicalConditionName("Custom")).toBe("Custom");
  });

  it("maps a status name to the Arabic server status id, including legacy English", () => {
    const statuses = [
      { id: "s-new", name: "جديد", color: "#2ecc71" },
      { id: "s-maint", name: "يحتاج صيانة", color: "#e67e22" },
      { id: "s-damaged", name: "تالف", color: "#e74c3c" },
    ];
    expect(statusIdByName(statuses, "جديد")).toBe("s-new");
    expect(statusIdByName(statuses, "New")).toBe("s-new");
    expect(statusIdByName(statuses, "needs maintenance")).toBe("s-maint");
    expect(statusIdByName(statuses, "غير موجود")).toBeNull();
  });

  it("restores the breakdown counts from saved notes and keeps the rest of the note", () => {
    const parsed = parseConditionNotes("تحتاج مراجعة الموقع\nتفصيل الحالة: جديد:5 | يحتاج صيانة:3 | تالف:1");
    expect(parsed.counts).toEqual([
      { statusName: "جديد", quantity: 5 },
      { statusName: "يحتاج صيانة", quantity: 3 },
      { statusName: "تالف", quantity: 1 },
    ]);
    expect(parsed.restNotes).toBe("تحتاج مراجعة الموقع");
  });

  it("still parses records saved by the older English build", () => {
    const parsed = parseConditionNotes("تفصيل الحالة: New:5 | Needs Maintenance:3 | Damaged:1");
    expect(parsed.counts).toEqual([
      { statusName: "New", quantity: 5 },
      { statusName: "Needs Maintenance", quantity: 3 },
      { statusName: "Damaged", quantity: 1 },
    ]);
  });

  it("returns empty counts when notes have no breakdown", () => {
    expect(parseConditionNotes("ملاحظة عادية")).toEqual({ counts: [], restNotes: "ملاحظة عادية" });
    expect(parseConditionNotes(null)).toEqual({ counts: [], restNotes: null });
  });
});
