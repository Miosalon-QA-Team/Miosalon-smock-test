import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { getCurrentDateTimeLabels } from '../config/env';

export type AutomationStatus = 'Automated' | 'Skipped (Policy)' | 'Skipped' | 'Not Automated';
export type ExecutionStatus = 'Passed' | 'Failed' | 'Timed Out' | 'Interrupted' | 'Skipped' | 'Not Run';
export type PlaywrightTestStatus = 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';

export interface MinimalStepNode {
  title: string;
  category: string;
  hasError: boolean;
  steps?: MinimalStepNode[];
}

export interface ExcelUpdatePayload {
  excelPath: string;
  sheetName?: string;
  mode: 'sync-automation' | 'append-execution' | 'sync-and-append';
  envName?: string;
  dateLabel?: string;
  timeLabel?: string;
  automationStatusByTc?: Record<string, AutomationStatus>;
  overwriteAutomationStatus?: boolean;
  resultsByTc?: Record<string, ExecutionStatus>;
}

export interface ExcelUpdateResponse {
  excelPath: string;
  sheetName: string;
  mode: string;
  automationStatusColumn: {
    index: number;
    letter: string;
    header: string;
    counts: Record<string, number>;
  };
  executionColumn?: {
    index: number;
    letter: string;
    header: string;
    counts: Record<string, number>;
  };
}

export const PROJECT_ROOT = path.resolve(__dirname, '..');
export const DEFAULT_TC_EXCEL_PATH = path.resolve(PROJECT_ROOT, 'docs', 'test-cases', 'Miosalon Smoke test TC.xlsx');
export const UPDATE_EXCEL_SCRIPT_PATH = path.resolve(PROJECT_ROOT, 'scripts', 'update_tc_excel.py');

const TC_ID_REGEX = /\bTC_(\d+)\b/gi;

const STATUS_PRECEDENCE: Record<ExecutionStatus, number> = {
  'Not Run': 0,
  Skipped: 1,
  Passed: 2,
  Interrupted: 3,
  'Timed Out': 4,
  Failed: 5,
};

const E2E_FALLBACK_TC_MAP: ReadonlyArray<{ pattern: RegExp; tcIds: string[] }> = [
  { pattern: /\[E2E\]\[TS_01-TS_02\]/i, tcIds: ['TC_01', 'TC_02', 'TC_03'] },
  {
    pattern: /\[E2E\]\[TS_03-TS_04\]/i,
    tcIds: ['TC_04', 'TC_05', 'TC_06', 'TC_07', 'TC_08', 'TC_09', 'TC_10', 'TC_11', 'TC_12', 'TC_13', 'TC_14'],
  },
  { pattern: /\[E2E\]\[TS_05\]/i, tcIds: ['TC_15', 'TC_16'] },
  { pattern: /\[E2E\]\[TS_06-TS_07\]/i, tcIds: ['TC_17', 'TC_18', 'TC_19', 'TC_20', 'TC_22', 'TC_23'] },
  { pattern: /\[E2E\]\[TS_08\]/i, tcIds: ['TC_24', 'TC_25'] },
];

/** Extracts unique normalized test case IDs (e.g., `TC_01`) from a test or step title. */
export function extractTcIds(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(TC_ID_REGEX)) {
    const num = match[1].padStart(2, '0');
    found.add(`TC_${num}`);
  }
  return Array.from(found);
}

/** Maps Playwright's test status to clean Excel execution status labels. */
export function mapPlaywrightStatus(status: PlaywrightTestStatus): ExecutionStatus {
  switch (status) {
    case 'passed':
      return 'Passed';
    case 'failed':
      return 'Failed';
    case 'timedOut':
      return 'Timed Out';
    case 'interrupted':
      return 'Interrupted';
    case 'skipped':
      return 'Skipped';
  }
}

/** Merges a candidate execution status into an accumulator map using failure > pass > skip precedence. */
export function mergeTcStatus(
  target: Record<string, ExecutionStatus>,
  tcId: string,
  candidate: ExecutionStatus
): void {
  const existing = target[tcId];
  if (!existing || STATUS_PRECEDENCE[candidate] >= STATUS_PRECEDENCE[existing]) {
    target[tcId] = candidate;
  }
}

function getE2EFallbackTcIds(title: string): string[] {
  for (const entry of E2E_FALLBACK_TC_MAP) {
    if (entry.pattern.test(title)) {
      return entry.tcIds;
    }
  }
  return [];
}

function collectTestStepNodes(
  steps: MinimalStepNode[] | undefined,
  out: Array<{ tcIds: string[]; hasError: boolean }>
): void {
  if (!steps || steps.length === 0) return;
  for (const step of steps) {
    if (step.category === 'test.step') {
      const tcIds = extractTcIds(step.title);
      if (tcIds.length > 0) {
        out.push({ tcIds, hasError: step.hasError });
      }
    }
    if (step.steps && step.steps.length > 0) {
      collectTestStepNodes(step.steps, out);
    }
  }
}

/**
 * Extracts per-TC execution status for a single completed Playwright test attempt.
 * Supports both `[TS_xx][TC_yy]` test titles and `[E2E]` tests annotated with `[TC_yy]` `test.step`s.
 */
export function extractTestTcStatuses(input: {
  title: string;
  status: PlaywrightTestStatus;
  steps?: MinimalStepNode[];
}): Record<string, ExecutionStatus> {
  const results: Record<string, ExecutionStatus> = {};
  const mappedTestStatus = mapPlaywrightStatus(input.status);
  const titleTcIds = extractTcIds(input.title);

  if (titleTcIds.length > 0) {
    for (const tcId of titleTcIds) {
      results[tcId] = mappedTestStatus;
    }
    return results;
  }

  const stepEntries: Array<{ tcIds: string[]; hasError: boolean }> = [];
  collectTestStepNodes(input.steps, stepEntries);

  let anyStepFailed = false;
  for (const entry of stepEntries) {
    let stepStatus: ExecutionStatus = 'Passed';
    if (entry.hasError) {
      anyStepFailed = true;
      stepStatus =
        input.status === 'timedOut' || input.status === 'interrupted' ? mappedTestStatus : 'Failed';
    }
    for (const tcId of entry.tcIds) {
      mergeTcStatus(results, tcId, stepStatus);
    }
  }

  const fallbackTcIds = getE2EFallbackTcIds(input.title);
  if (fallbackTcIds.length > 0) {
    if (stepEntries.length === 0) {
      for (const tcId of fallbackTcIds) {
        results[tcId] = mappedTestStatus;
      }
    } else if (
      (input.status === 'failed' || input.status === 'timedOut' || input.status === 'interrupted') &&
      !anyStepFailed
    ) {
      for (const tcId of fallbackTcIds) {
        if (!results[tcId]) {
          results[tcId] = mappedTestStatus;
        }
      }
    }
  }

  return results;
}

/** Aggregates final test attempts across all non-unit tests into a single per-TC status map. */
export function aggregateTcResults(
  attempts: Array<{ title: string; status: PlaywrightTestStatus; steps?: MinimalStepNode[] }>
): Record<string, ExecutionStatus> {
  const aggregated: Record<string, ExecutionStatus> = {};
  for (const attempt of attempts) {
    const perTest = extractTestTcStatuses(attempt);
    for (const [tcId, status] of Object.entries(perTest)) {
      mergeTcStatus(aggregated, tcId, status);
    }
  }
  return aggregated;
}

/**
 * Scans Playwright spec files (excluding `tests/unit`) to determine static Automation Status per `TC_xx`.
 */
export function discoverAutomationStatusFromTests(
  testsDir: string = path.resolve(PROJECT_ROOT, 'tests')
): Record<string, AutomationStatus> {
  const statusMap: Record<string, AutomationStatus> = {};
  if (!fs.existsSync(testsDir)) {
    return statusMap;
  }

  const specFiles: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'unit') continue;
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.spec.ts')) {
        specFiles.push(fullPath);
      }
    }
  };
  walk(testsDir);

  const testCallRegex =
    /\btest(?:\.(skip|fixme|only))?\s*\(\s*(['"`])((?:\\.|(?!\2)[\s\S])*?)\2/g;

  for (const filePath of specFiles) {
    const content = fs.readFileSync(filePath, 'utf-8');
    for (const match of content.matchAll(testCallRegex)) {
      const modifier = match[1];
      const title = match[3];
      const tcIds = extractTcIds(title);
      if (tcIds.length === 0) continue;

      let derived: AutomationStatus = 'Automated';
      if (modifier === 'skip' || modifier === 'fixme') {
        const nearbySnippet = content.slice(match.index ?? 0, (match.index ?? 0) + 450);
        derived = /policy/i.test(nearbySnippet) ? 'Skipped (Policy)' : 'Skipped';
      }

      for (const tcId of tcIds) {
        if (statusMap[tcId] !== 'Automated') {
          statusMap[tcId] = derived;
        }
      }
    }
  }

  return statusMap;
}

/** Formats date (`DD MMM, YYYY`) and time (`h:mm AM/PM`) for execution column headers. */
export function formatExecutionDateTime(now: Date = new Date()): {
  dateLabel: string;
  timeLabel: string;
} {
  const { currentDate, currentTime } = getCurrentDateTimeLabels(now);
  return {
    dateLabel: currentDate,
    timeLabel: currentTime,
  };
}

/** Invokes the Python `openpyxl` updater to modify the TC workbook atomically. */
export function runTcExcelUpdate(payload: ExcelUpdatePayload): ExcelUpdateResponse {
  const rawOutput = execFileSync('python3', [UPDATE_EXCEL_SCRIPT_PATH], {
    input: JSON.stringify(payload),
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return JSON.parse(rawOutput.trim()) as ExcelUpdateResponse;
}
