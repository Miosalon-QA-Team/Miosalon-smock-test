import path from 'path';
import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestResult, TestStep } from '@playwright/test/reporter';
import { env as defaultEnv, resolveEnv } from '../config/env';
import {
  aggregateTcResults,
  DEFAULT_TC_EXCEL_PATH,
  discoverAutomationStatusFromTests,
  formatExecutionDateTime,
  runTcExcelUpdate,
  type MinimalStepNode,
  type PlaywrightTestStatus,
} from '../utils/tcExcelUpdater';

export interface ExcelStatusReporterOptions {
  /** Override target Excel workbook path (defaults to `docs/test-cases/Miosalon Smoke test TC.xlsx`). */
  excelPath?: string;
  /** Override worksheet name (defaults to `Manual Test Cases`). */
  sheetName?: string;
  /** Skip updating Excel when tests run under the `unit` project (default: true). */
  ignoreUnitProject?: boolean;
  /** Optional explicit environment key override. */
  envKey?: string;
}

interface RecordedAttempt {
  title: string;
  status: PlaywrightTestStatus;
  steps: MinimalStepNode[];
}

function getProjectName(test: TestCase): string | undefined {
  let suite: Suite | undefined = test.parent;
  while (suite) {
    const project = suite.project();
    if (project) {
      return project.name;
    }
    suite = suite.parent;
  }
  return undefined;
}

function toMinimalSteps(steps: TestStep[] | undefined): MinimalStepNode[] {
  if (!steps || steps.length === 0) return [];
  return steps.map((step) => ({
    title: step.title,
    category: step.category,
    hasError: Boolean(step.error),
    steps: toMinimalSteps(step.steps),
  }));
}

/**
 * Custom Playwright Reporter that appends an execution column named `<EnvName> - <Date>`
 * (e.g., `QA - 07 Dec, 2026`) to `docs/test-cases/Miosalon Smoke test TC.xlsx` (`Manual Test Cases` sheet)
 * after running server tests (`chromium` project). Ignores local `unit` tests and `--list`.
 */
export class ExcelStatusReporter implements Reporter {
  private readonly excelPath: string;
  private readonly sheetName: string;
  private readonly ignoreUnitProject: boolean;
  private readonly envKeyOverride?: string;
  private readonly latestAttempts = new Map<string, RecordedAttempt>();
  private runStartedAt = new Date();
  private resolvedEnvName = defaultEnv.name;

  constructor(options: ExcelStatusReporterOptions = {}) {
    this.excelPath = options.excelPath ?? process.env.TC_EXCEL_PATH ?? DEFAULT_TC_EXCEL_PATH;
    this.sheetName = options.sheetName ?? 'Manual Test Cases';
    this.ignoreUnitProject = options.ignoreUnitProject ?? true;
    this.envKeyOverride = options.envKey;
  }

  onBegin(config: FullConfig, _suite: Suite): void {
    this.runStartedAt = new Date();
    this.latestAttempts.clear();
    const metadataEnv = typeof config?.metadata?.env === 'string' ? config.metadata.env : undefined;
    const resolved = resolveEnv(this.envKeyOverride ?? metadataEnv);
    this.resolvedEnvName = resolved.name;
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const projectName = getProjectName(test);
    if (this.ignoreUnitProject && projectName === 'unit') {
      return;
    }

    this.latestAttempts.set(test.id, {
      title: test.title,
      status: result.status,
      steps: toMinimalSteps(result.steps),
    });
  }

  onEnd(_result: FullResult): void {
    if (process.env.SKIP_EXCEL_REPORT === 'true') {
      return;
    }
    if (this.latestAttempts.size === 0) {
      return;
    }

    try {
      const resultsByTc = aggregateTcResults(Array.from(this.latestAttempts.values()));
      const { dateLabel, timeLabel } = formatExecutionDateTime(this.runStartedAt);
      const automationStatusByTc = discoverAutomationStatusFromTests();

      const response = runTcExcelUpdate({
        excelPath: this.excelPath,
        sheetName: this.sheetName,
        mode: 'append-execution',
        envName: this.resolvedEnvName,
        dateLabel,
        timeLabel,
        automationStatusByTc,
        resultsByTc,
      });

      const colName = response.executionColumn?.header ?? `${this.resolvedEnvName} - ${dateLabel}`;
      const counts = JSON.stringify(response.executionColumn?.counts ?? {});
      console.log(
        `[Excel Reporter] Updated ${path.basename(response.excelPath)} -> Column "${colName}" (${counts})`
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[Excel Reporter] Failed to update ${this.excelPath}: ${message}`);
    }
  }
}

export default ExcelStatusReporter;
