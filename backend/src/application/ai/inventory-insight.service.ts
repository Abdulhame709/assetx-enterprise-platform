/**
 * InventoryInsightService — L1 report assistance for an inventory cycle.
 *
 * It summarises the computed cycle results and the most affected locations.
 * The deterministic rules output is always available; an LLM may rephrase it
 * when a provider is configured. It never changes an asset, a count or a
 * movement — the reviewer decides whether to accept the text.
 *
 * Reference: docs/AI-Assisted-Location-Inventory-Implementation-Spec.md (L1)
 */
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit.service';
import { InventoryResultService } from '../inventory-result.service';
import { AUDIT_EVENTS } from '../../core/constants/audit-events';
import { AiTextPort } from '../../core/ports/ai-text.port';
import { AI_TEXT_PORT } from '../../core/ports/tokens';

export type InventoryInsightSource = 'llm' | 'deterministic';

export interface InventoryInsight {
  cycle_id: string;
  source: InventoryInsightSource;
  provider: string;
  model: string | null;
  summary: string;
  key_findings: string[];
  warnings: string[];
  top_locations: Array<{
    location: string;
    expected: number;
    counted: number;
    uncounted: number;
    transferred: number;
  }>;
  confidence: number;
  evidence: string[];
  generated_at: string;
}

interface InventoryEvidence {
  cycle_id: string;
  year: number;
  status: string;
  expected_assets: number;
  inventoried: number;
  completion: number;
  matched: number;
  missing: number;
  transferred: number;
  deficit: number;
  surplus: number;
  not_inventoried: number;
  top_locations: InventoryInsight['top_locations'];
}

interface NarrativePayload {
  summary: unknown;
  key_findings: unknown;
  warnings: unknown;
  confidence: unknown;
  evidence: unknown;
}

@Injectable()
export class InventoryInsightService {
  constructor(
    private readonly results: InventoryResultService,
    private readonly audit: AuditService,
    @Inject(AI_TEXT_PORT) private readonly ai: AiTextPort,
  ) {}

  async generate(cycleId: string, tenantId: string, userId: string): Promise<InventoryInsight> {
    const summary = await this.results.getSummary(cycleId, tenantId);
    const breakdown = await this.results.getLocationBreakdown(cycleId, tenantId);
    const evidence: InventoryEvidence = {
      cycle_id: cycleId,
      year: breakdown.cycle.year,
      status: summary.status,
      expected_assets: summary.expected_assets,
      inventoried: summary.inventoried,
      completion: summary.completion,
      matched: summary.found,
      missing: summary.missing,
      transferred: summary.transferred,
      deficit: summary.deficit,
      surplus: summary.extra,
      not_inventoried: summary.not_inventoried,
      top_locations: [...breakdown.locations]
        .sort((left, right) => (right.uncounted + right.transferred) - (left.uncounted + left.transferred))
        .slice(0, 5)
        .map((location) => ({
          location: location.full_path || location.name,
          expected: location.expected,
          counted: location.counted,
          uncounted: location.uncounted,
          transferred: location.transferred,
        })),
    };

    let insight = this.deterministic(evidence);
    if (this.ai.isAvailable()) {
      try {
        const response = await this.ai.complete({
          messages: [
            {
              role: 'system',
              content: [
                'أنت مساعد جرد مؤسسي عربي دقيق.',
                'حلل بيانات JSON المرفقة فقط ولا تخترع أرقاماً أو مواقع.',
                'أعد JSON مطابقاً للمخطط المطلوب، بنص واضح ومختصر.',
                'لا تقترح تغيير موقع أو كمية أو حالة أي أصل تلقائياً.',
              ].join(' '),
            },
            {
              role: 'user',
              content: `نتائج دورة الجرد الموثوقة:\n${JSON.stringify(evidence)}`,
            },
          ],
          maxTokens: 800,
          responseFormat: {
            name: 'assetx_inventory_insight',
            strict: true,
            schema: {
              type: 'object',
              properties: {
                summary: { type: 'string' },
                key_findings: { type: 'array', items: { type: 'string' }, maxItems: 5 },
                warnings: { type: 'array', items: { type: 'string' }, maxItems: 5 },
                confidence: { type: 'number', minimum: 0, maximum: 1 },
                evidence: { type: 'array', items: { type: 'string' }, maxItems: 8 },
              },
              required: ['summary', 'key_findings', 'warnings', 'confidence', 'evidence'],
              additionalProperties: false,
            },
          },
        });
        const parsed = this.parse(response.content);
        if (parsed) {
          insight = {
            ...insight,
            ...parsed,
            source: 'llm',
            provider: response.provider,
            model: response.model,
            generated_at: new Date().toISOString(),
          };
        }
      } catch {
        // The deterministic summary is the safe fallback.
      }
    }

    await this.audit.log({
      tenant_id: tenantId,
      userId,
      action: AUDIT_EVENTS.AI_INVENTORY_EXPLANATION_GENERATED,
      entity: 'inventory',
      entityId: cycleId,
      metadata: {
        source: insight.source,
        provider: insight.provider,
        model: insight.model,
        confidence: insight.confidence,
      },
    }).catch(() => undefined);

    return insight;
  }

  private deterministic(evidence: InventoryEvidence): InventoryInsight {
    const summary = evidence.expected_assets === 0
      ? 'لا توجد أصول في لقطة هذه الدورة، لذلك لا توجد فروقات لعرضها.'
      : `اكتمل جرد ${this.number(evidence.inventoried)} من ${this.number(evidence.expected_assets)} أصلاً بنسبة ${evidence.completion}%. `
        + `المطابق ${this.number(evidence.matched)}، والمفقود ${this.number(evidence.missing)}، والمنقول ${this.number(evidence.transferred)}، `
        + `وغير المجرّد ${this.number(evidence.not_inventoried)}.`;
    const keyFindings = [
      `نسبة الإنجاز: ${evidence.completion}%.`,
      `العجز: ${this.number(evidence.deficit)} · الزيادة: ${this.number(evidence.surplus)}.`,
      ...evidence.top_locations.slice(0, 3).map((location) =>
        `${location.location}: ${this.number(location.counted)} من ${this.number(location.expected)} مجرّد `
        + `(${this.number(location.uncounted)} دون جرد، ${this.number(location.transferred)} منقول).`),
    ];
    const warnings: string[] = [];
    if (evidence.missing > 0) warnings.push(`يوجد ${this.number(evidence.missing)} أصل مفقود يحتاج مراجعة بشرية.`);
    if (evidence.transferred > 0) warnings.push(`يوجد ${this.number(evidence.transferred)} أصل في موقع مختلف؛ اقتراحات النقل تحتاج اعتماداً.`);
    if (evidence.not_inventoried > 0) warnings.push(`ما زال ${this.number(evidence.not_inventoried)} سجلاً دون جرد.`);
    return {
      cycle_id: evidence.cycle_id,
      source: 'deterministic',
      provider: 'assetx-rules',
      model: null,
      summary,
      key_findings: keyFindings,
      warnings,
      top_locations: evidence.top_locations,
      confidence: 1,
      evidence: [
        `expected_assets=${evidence.expected_assets}`,
        `inventoried=${evidence.inventoried}`,
        `completion=${evidence.completion}`,
        `missing=${evidence.missing}`,
        `transferred=${evidence.transferred}`,
        `not_inventoried=${evidence.not_inventoried}`,
      ],
      generated_at: new Date().toISOString(),
    };
  }

  private parse(value: string): Pick<InventoryInsight, 'summary' | 'key_findings' | 'warnings' | 'confidence' | 'evidence'> | null {
    let parsed: NarrativePayload;
    try {
      parsed = JSON.parse(value) as NarrativePayload;
    } catch {
      return null;
    }
    if (
      typeof parsed.summary !== 'string'
      || !Array.isArray(parsed.key_findings)
      || !Array.isArray(parsed.warnings)
      || !Array.isArray(parsed.evidence)
      || typeof parsed.confidence !== 'number'
      || !Number.isFinite(parsed.confidence)
    ) return null;
    const strings = (items: unknown[]) => items
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim().slice(0, 300))
      .filter(Boolean)
      .slice(0, 8);
    const keyFindings = strings(parsed.key_findings);
    const warnings = strings(parsed.warnings);
    if (!keyFindings.length && !warnings.length) return null;
    return {
      summary: parsed.summary.trim().slice(0, 1_000),
      key_findings: keyFindings,
      warnings,
      confidence: Math.min(1, Math.max(0, parsed.confidence)),
      evidence: strings(parsed.evidence),
    };
  }

  private number(value: number): string {
    return new Intl.NumberFormat('ar-SA').format(Number.isFinite(value) ? value : 0);
  }
}
