/**
 * AppModule — composition root wiring infrastructure, application, and API layers.
 * Clean Architecture: core defines ports (injectable via string tokens); infrastructure
 * implements them; API consumes services. Ports are injected by token to satisfy NestJS.
 */
import { Module, Global } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { buildThrottlers } from './common/http/throttle-config';
import { randomBytes } from 'crypto';
import { ScheduledReportService } from './application/scheduled-report.service';
import { ReportBuilderService } from './application/report-builder.service';
import { ReportTemplateService } from './application/report-template.service';
import { AnalyticsService } from './application/analytics.service';
import { ReportNarrativeService } from './application/ai/report-narrative.service';
import { OpenAiCompatibleTextProvider } from './infrastructure/ai/openai-compatible-text.provider';
import { ReportAiController } from './api/ai/report-ai.controller';
import { PGlite } from '@electric-sql/pglite';
import { PGliteDatabase } from './infrastructure/database/pglite.database';
import { PostgresDatabase } from './infrastructure/database/postgres.database';
import { initLocalDatabase } from './bootstrap/db-init';
import { applyMigrations } from './bootstrap/migrations';
import { BcryptHasher } from './infrastructure/auth/bcrypt.hasher';
import { JwtTokenManager } from './infrastructure/auth/jwt.token-manager';
import { UserRepository } from './infrastructure/repositories/user.repository';
import { AuthService } from './application/auth.service';
import { UsersService } from './application/users.service';
import { AuthController } from './api/auth/auth.controller';
import { HealthController } from './api/health/health.controller';
import { UsersController } from './api/users/users.controller';
import { TenantController } from './api/tenant/tenant.controller';
import { AuthGuard } from './common/guards/auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { PermissionGuard } from './common/guards/permission.guard';
import { DatabasePort } from './core/ports/database.port';
import { AssetService } from './application/asset.service';
import { AssetRepository } from './infrastructure/repositories/asset.repository';
import { AssetController } from './api/assets/asset.controller';
import { AssetIntegrityController } from './api/assets/asset-integrity.controller';
import { AssetIntegrityService } from './application/asset-integrity.service';
import { AssetImportController } from './api/assets/asset-import.controller';
import { AssetImportService } from './application/asset-import.service';
import { MasterDataImportController } from './api/imports/master-data-import.controller';
import { MasterDataImportService } from './application/master-data-import.service';
import { AssetAnalyticsController } from './api/assets/asset-analytics.controller';
import { LifecycleController } from './api/lifecycle/lifecycle.controller';
import { LocationService } from './application/location.service';
import { LocationRepository } from './infrastructure/repositories/location.repository';
import { LocationController } from './api/locations/location.controller';
import { LocationTypeService } from './application/location-type.service';
import { LocationTypeRepository } from './infrastructure/repositories/location-type.repository';
import { LocationTypeController } from './api/locations/location-type.controller';
import { CategoryService } from './application/category.service';
import { CategoryRepository } from './infrastructure/repositories/category.repository';
import { CategoryController } from './api/categories/category.controller';
import { StatusService } from './application/status.service';
import { StatusRepository } from './infrastructure/repositories/status.repository';
import { StatusController } from './api/statuses/status.controller';
import { ModelService } from './application/model.service';
import { ModelRepository } from './infrastructure/repositories/model.repository';
import { ModelController } from './api/models/model.controller';
import { EmployeeService } from './application/employee.service';
import { EmployeeRepository } from './infrastructure/repositories/employee.repository';
import { EmployeeController } from './api/employees/employee.controller';
import { CycleService } from './application/cycle.service';
import { CycleRepository } from './infrastructure/repositories/cycle.repository';
import { RecordRepository } from './infrastructure/repositories/record.repository';
import { RecordService } from './application/record.service';
import { ResultRepository } from './infrastructure/repositories/result.repository';
import { InventoryResultService } from './application/inventory-result.service';
import { InventoryProposalService } from './application/inventory-proposal.service';
import { InventoryInsightService } from './application/ai/inventory-insight.service';
import { InventoryController } from './api/inventory/inventory.controller';
import { MovementService } from './application/movement.service';
import { MovementRepository } from './infrastructure/repositories/movement.repository';
import { MovementController } from './api/movements/movement.controller';
import { MaintenanceService } from './application/maintenance.service';
import { MaintenanceRepository } from './infrastructure/repositories/maintenance.repository';
import { MaintenanceController } from './api/maintenance/maintenance.controller';
import { ReportingService } from './application/reporting.service';
import { ReportingRepository } from './infrastructure/repositories/reporting.repository';
import { DashboardController } from './api/dashboard/dashboard.controller';
import { AuditService } from './application/audit.service';
import { AuditRepository } from './infrastructure/repositories/audit.repository';
import { AuditInterceptor } from './common/interceptors/audit.interceptor';
import { AuditController } from './api/audit/audit.controller';
import { ComplianceService } from './application/compliance.service';
import { ComplianceController } from './api/compliance/compliance.controller';
import { IntegrityCheckerService } from './application/integrity-checker.service';
import { EventBus } from './core/events/event-bus';
import { NotificationRepository } from './infrastructure/repositories/notification.repository';
import { NotificationService } from './application/notification.service';
import { TemplateRenderer } from './application/template-renderer.service';
import { SSEManager } from './common/sse/sse-manager';
import { RealtimeService } from './application/realtime.service';
import { NotificationController } from './api/notifications/notification.controller';
import { CsvGenerator } from './infrastructure/export/csv.generator';
import { ExcelGenerator } from './infrastructure/export/excel.generator';
import { PdfGenerator } from './infrastructure/export/pdf.generator';
import { FileGeneratorFactory } from './infrastructure/export/file-generator.factory';
import { ExportDataAdapter } from './application/export/adapters/export-data.adapter';
import { AssetsExportProvider } from './application/export/providers/assets-export.provider';
import { MovementsExportProvider } from './application/export/providers/movements-export.provider';
import { InventoryExportProvider } from './application/export/providers/inventory-export.provider';
import { AuditExportProvider } from './application/export/providers/audit-export.provider';
import { DashboardExportProvider } from './application/export/providers/dashboard-export.provider';
import { AssetLocationsExportProvider } from './application/export/providers/asset-locations-export.provider';
import { AssetTypesExportProvider } from './application/export/providers/asset-types-export.provider';
import { DuplicatesExportProvider } from './application/export/providers/duplicates-export.provider';
import { InventoryFormExportProvider } from './application/export/providers/inventory-form-export.provider';
import { EmployeeCustodyExportProvider } from './application/export/providers/employee-custody-export.provider';
import { DataQualityExportProvider } from './application/export/providers/data-quality-export.provider';
import { DQ_RESOURCES, DataQualityService } from './application/export/data-quality.service';
import { ExportService } from './application/export.service';
import { ExportController } from './api/export/export.controller';
import { ExportPipelineService } from './application/export/export-pipeline.service';
import { ExportProfileRegistry } from './application/export/export-profile.registry';
import { ExportMetricsService } from './application/export/export-metrics.service';
import { SettingsService } from './application/settings.service';
import { BackupRunnerService } from './application/backup-runner.service';
import { SettingsController } from './api/settings/settings.controller';
import { ReportMetaService } from './application/export/report-meta.service';
import { CsvExportStrategy } from './infrastructure/export/strategies/csv-export.strategy';
import { ExcelExportStrategy } from './infrastructure/export/strategies/excel-export.strategy';
import { PdfExportStrategy } from './infrastructure/export/strategies/pdf-export.strategy';
import { ExportStrategyFactory } from './infrastructure/export/strategies/export-strategy.factory';
import { AssetLifecycleStateMachineService } from './application/lifecycle-state-machine.service';
import { LifecycleReadService } from './application/lifecycle-read.service';
import { AssetAnalyticsService } from './application/asset-analytics.service';
import { LifecycleStateConfig } from './application/lifecycle/lifecycle-state.config';
import { AssetLifecycleSnapshotAdapter } from './application/lifecycle/asset-lifecycle-snapshot.adapter';
import { LifecycleEventService } from './application/lifecycle/lifecycle-event.service';
import { LifecycleEventSubscriber } from './application/lifecycle/lifecycle-event.subscriber';
import { WorkflowEngineService } from './application/workflow-engine.service';
import { BusinessRulesEngineService } from './application/business-rules-engine.service';
import { SearchQueryBuilder } from './application/search/search-query-builder';
import { AssetsSearchProvider } from './application/search/providers/assets-search.provider';
import { MovementsSearchProvider } from './application/search/providers/movements-search.provider';
import { AuditSearchProvider } from './application/search/providers/audit-search.provider';
import { SearchService } from './application/search.service';
import { SearchController } from './api/search/search.controller';
import { SavedSearchRepository } from './infrastructure/repositories/saved-search.repository';
import { SavedSearchService } from './application/saved-search.service';
import { SavedSearchController } from './api/search/saved-search.controller';
import { SavedReportTemplateRepository } from './infrastructure/repositories/saved-report-template.repository';
import { SavedReportTemplateService } from './application/saved-report-template.service';
import { ReportTemplateController } from './api/report-templates/report-template.controller';
import { FieldInventoryPlanRepository } from './infrastructure/repositories/field-inventory-plan.repository';
import { FieldInventoryPlanService } from './application/field-inventory-plan.service';
import { FieldInventoryPlanController } from './api/field-inventory/field-inventory-plan.controller';
import {
  DATABASE_PORT,
  PASSWORD_HASHER,
  TOKEN_MANAGER,
  ASSET_PORT,
  LOCATION_PORT,
  LOCATION_TYPE_PORT,
  CATEGORY_PORT,
  STATUS_PORT,
  MODEL_PORT,
  EMPLOYEE_PORT,
  CYCLE_PORT,
  RECORD_PORT,
  RESULT_PORT,
  MOVEMENT_PORT,
  MAINTENANCE_PORT,
  REPORTING_PORT,
  AUDIT_PORT,
  EVENT_BUS,
  NOTIFICATION_PORT,
  REALTIME_PORT,
  EXPORT_PROVIDERS,
  EXPORT_STRATEGIES,
  SEARCH_PROVIDERS,
  SAVED_SEARCH_PORT,
  SAVED_REPORT_TEMPLATE_PORT,
  FIELD_INVENTORY_PLAN_PORT,
  AI_TEXT_PORT,
} from './core/ports/tokens';

// Secrets come from the environment (Vault in production). There is no
// hard-coded fallback: when unset outside production, a random per-process
// secret is generated, so sessions simply end when the server restarts.
// Production refuses to start without real secrets (see assertProductionConfig).
// Resolved lazily (inside the provider factory) so values loaded from
// backend/.env by bootstrap() are honoured; module-level evaluation would run
// before that file is read.
let jwtSecrets: { access: string; refresh: string } | undefined;
function resolveJwtSecrets(): { access: string; refresh: string } {
  jwtSecrets ??= {
    access: process.env.JWT_ACCESS_SECRET?.trim() || randomBytes(48).toString('base64url'),
    refresh: process.env.JWT_REFRESH_SECRET?.trim() || randomBytes(48).toString('base64url'),
  };
  return jwtSecrets;
}

@Global()
@Module({
  imports: [
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot(buildThrottlers()),
  ],
  providers: [
    {
      provide: DATABASE_PORT,
      useFactory: async (): Promise<DatabasePort> => {
        if (process.env.DATABASE_URL) {
          const db = new PostgresDatabase(process.env.DATABASE_URL);
          if (process.env.RUN_MIGRATIONS === 'true') {
            await applyMigrations(db);
          }
          return db;
        }

        const pg = new PGlite();
        // PGlite remains the local/test fallback; production must set DATABASE_URL.
        await initLocalDatabase(pg);
        return new PGliteDatabase(pg);
      },
    },
    { provide: PASSWORD_HASHER, useClass: BcryptHasher },
    {
      provide: TOKEN_MANAGER,
      useFactory: () => {
        const { access, refresh } = resolveJwtSecrets();
        return new JwtTokenManager(access, refresh);
      },
    },
    UserRepository,
    AuthService,
    UsersService,
    {
      provide: ASSET_PORT,
      useClass: AssetRepository,
    },
    AssetService,
    AssetIntegrityService,
    AssetImportService,
    MasterDataImportService,
    { provide: LOCATION_PORT, useClass: LocationRepository },
    LocationService,
    { provide: LOCATION_TYPE_PORT, useClass: LocationTypeRepository },
    LocationTypeService,
    { provide: CATEGORY_PORT, useClass: CategoryRepository },
    CategoryService,
    { provide: STATUS_PORT, useClass: StatusRepository },
    StatusService,
    { provide: MODEL_PORT, useClass: ModelRepository },
    ModelService,
    { provide: EMPLOYEE_PORT, useClass: EmployeeRepository },
    EmployeeService,
    { provide: CYCLE_PORT, useClass: CycleRepository },
    { provide: RECORD_PORT, useClass: RecordRepository },
    { provide: RESULT_PORT, useClass: ResultRepository },
    { provide: MOVEMENT_PORT, useClass: MovementRepository },
    { provide: MAINTENANCE_PORT, useClass: MaintenanceRepository },
    { provide: REPORTING_PORT, useClass: ReportingRepository },
    { provide: AUDIT_PORT, useClass: AuditRepository },
    AuditService,
    ComplianceService,
    IntegrityCheckerService,
    { provide: EVENT_BUS, useClass: EventBus },
    { provide: NOTIFICATION_PORT, useClass: NotificationRepository },
    { provide: REALTIME_PORT, useClass: SSEManager },
    TemplateRenderer,
    NotificationService,
    SSEManager,
    RealtimeService,
    CsvGenerator,
    ExcelGenerator,
    PdfGenerator,
    FileGeneratorFactory,
    ExportDataAdapter,
    AssetsExportProvider,
    MovementsExportProvider,
    InventoryExportProvider,
    AuditExportProvider,
    DashboardExportProvider,
    AssetLocationsExportProvider,
    AssetTypesExportProvider,
    DuplicatesExportProvider,
    InventoryFormExportProvider,
    EmployeeCustodyExportProvider,
    DataQualityService,
    {
      provide: EXPORT_PROVIDERS,
      // The six data-quality reports share one service; one provider is made per report.
      useFactory: (...deps) => {
        const dataQuality = deps[deps.length - 1] as DataQualityService;
        return [...deps.slice(0, -1), ...DQ_RESOURCES.map((resource) => new DataQualityExportProvider(resource, dataQuality))];
      },
      inject: [
        AssetsExportProvider, MovementsExportProvider, InventoryExportProvider, AuditExportProvider, DashboardExportProvider,
        AssetLocationsExportProvider, AssetTypesExportProvider, DuplicatesExportProvider, InventoryFormExportProvider,
        EmployeeCustodyExportProvider, DataQualityService,
      ],
    },
    CsvExportStrategy,
    ExcelExportStrategy,
    PdfExportStrategy,
    {
      provide: EXPORT_STRATEGIES,
      useFactory: (csv, excel, pdf) => [csv, excel, pdf],
      inject: [CsvExportStrategy, ExcelExportStrategy, PdfExportStrategy],
    },
    ExportStrategyFactory,
    ExportProfileRegistry,
    ExportMetricsService,
    SettingsService,
    BackupRunnerService,
    ReportMetaService,
    ExportPipelineService,
    ExportService,
    LifecycleStateConfig,
    AssetLifecycleStateMachineService,
    AssetLifecycleSnapshotAdapter,
    LifecycleReadService,
    AssetAnalyticsService,
    LifecycleEventService,
    LifecycleEventSubscriber,
    WorkflowEngineService,
    BusinessRulesEngineService,
    ScheduledReportService,
    ReportBuilderService,
    ReportTemplateService,
    AnalyticsService,
    SearchQueryBuilder,
    AssetsSearchProvider,
    MovementsSearchProvider,
    AuditSearchProvider,
    {
      provide: SEARCH_PROVIDERS,
      useFactory: (assets, movements, audit) => [assets, movements, audit],
      inject: [AssetsSearchProvider, MovementsSearchProvider, AuditSearchProvider],
    },
    SearchService,
    { provide: SAVED_SEARCH_PORT, useClass: SavedSearchRepository },
    SavedSearchService,
    { provide: SAVED_REPORT_TEMPLATE_PORT, useClass: SavedReportTemplateRepository },
    SavedReportTemplateService,
    { provide: FIELD_INVENTORY_PLAN_PORT, useClass: FieldInventoryPlanRepository },
    FieldInventoryPlanService,
    { provide: AI_TEXT_PORT, useClass: OpenAiCompatibleTextProvider },
    ReportNarrativeService,
    CycleService,
    RecordService,
    InventoryResultService,
    InventoryProposalService,
    InventoryInsightService,
    MovementService,
    MaintenanceService,
    ReportingService,
    {
      provide: AuthGuard,
      useFactory: (tokens: JwtTokenManager, db: DatabasePort) => new AuthGuard(tokens, db),
      inject: [TOKEN_MANAGER, DATABASE_PORT],
    },
    RolesGuard,
    PermissionGuard,
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
  controllers: [
    HealthController, AuthController, UsersController, TenantController, AssetController, AssetIntegrityController, AssetImportController, AssetAnalyticsController, LifecycleController,
    LocationController, LocationTypeController, CategoryController, ModelController, EmployeeController,
    StatusController, MasterDataImportController,
    InventoryController, MovementController, MaintenanceController, DashboardController, AuditController, ComplianceController,
    NotificationController, ExportController, SearchController, SavedSearchController, ReportTemplateController, ReportAiController, SettingsController,
    FieldInventoryPlanController,
  ],
  exports: [DATABASE_PORT, TOKEN_MANAGER, PASSWORD_HASHER, UserRepository, AuthService, UsersService, ASSET_PORT, AssetService, AUDIT_PORT, AuditService],
})
export class AppModule {}
