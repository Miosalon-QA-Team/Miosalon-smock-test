import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import type { FullConfig, FullResult, Suite, TestCase, TestResult, TestStep } from '@playwright/test/reporter';
import { test, expect } from '../../fixtures/testFixtures';
import { ExcelStatusReporter } from '../../reporters/excelStatusReporter';
import {
  aggregateTcResults,
  DEFAULT_TC_EXCEL_PATH,
  discoverAutomationStatusFromTests,
  extractTcIds,
  extractTestTcStatuses,
  formatExecutionDateTime,
  runTcExcelUpdate,
} from '../../utils/tcExcelUpdater';

function inspectWorkbookViaPython(excelPath: string): {
  sheets: string[];
  headers: Array<string | null>;
  rows: Record<string, Array<string | null>>;
  mergedCount: number;
  freezePanes: string | null;
} {
  const script = `
import json, sys, openpyxl
wb = openpyxl.load_workbook(sys.argv[1])
ws = wb['Manual Test Cases']
headers = [ws.cell(1, c).value for c in range(1, ws.max_column + 1)]
rows = {}
for r in range(2, ws.max_row + 1):
    tc = ws.cell(r, 2).value
    if tc:
        rows[str(tc)] = [ws.cell(r, c).value for c in range(1, ws.max_column + 1)]
print(json.dumps({
    'sheets': wb.sheetnames,
    'headers': headers,
    'rows': rows,
    'mergedCount': len(ws.merged_cells.ranges),
    'freezePanes': ws.freeze_panes,
}))
`;
  const output = execFileSync('python3', ['-c', script, excelPath], { encoding: 'utf-8' });
  return JSON.parse(output.trim());
}

function prepareCleanTempWorkbook(targetPath: string): void {
  fs.copyFileSync(DEFAULT_TC_EXCEL_PATH, targetPath);
  const script = `
import sys, openpyxl
wb = openpyxl.load_workbook(sys.argv[1])
ws = wb['Manual Test Cases']
auto_col = None
for c in range(1, ws.max_column + 1):
    if str(ws.cell(1, c).value or '').strip().lower() == 'automation status':
        auto_col = c
        break
if auto_col and ws.max_column > auto_col:
    ws.delete_cols(auto_col + 1, ws.max_column - auto_col)
wb.save(sys.argv[1])
`;
  execFileSync('python3', ['-c', script, targetPath], { encoding: 'utf-8' });
}

function makeMockTestCase(opts: {
  id: string;
  title: string;
  projectName?: string;
}): TestCase {
  const projectSuite = {
    project: () => ({ name: opts.projectName ?? 'chromium' }),
    parent: undefined,
  } as unknown as Suite;

  return {
    id: opts.id,
    title: opts.title,
    parent: projectSuite,
  } as unknown as TestCase;
}

function makeMockStep(opts: {
  title: string;
  category?: string;
  hasError?: boolean;
  steps?: TestStep[];
}): TestStep {
  return {
    title: opts.title,
    category: opts.category ?? 'test.step',
    error: opts.hasError ? { message: 'Mock assertion failed' } : undefined,
    steps: opts.steps ?? [],
  } as unknown as TestStep;
}

test.describe('@excel Excel Status Tracking & Execution Reporter', () => {
  test('[Excel][Discovery] discovers Automated statuses sequentially across TC_01..TC_31', () => {
    const map = discoverAutomationStatusFromTests();
    for (let i = 1; i <= 31; i++) {
      const tcId = `TC_${String(i).padStart(2, '0')}`;
      expect(map[tcId], `Expected ${tcId} to be Automated`).toBe('Automated');
    }
    expect(Object.keys(map)).toHaveLength(31);
  });

  test('[Excel][Workbook] real Miosalon Smoke test TC.xlsx contains sequential TC_01..TC_31 and Automation Status column', () => {
    const info = inspectWorkbookViaPython(DEFAULT_TC_EXCEL_PATH);
    expect(info.sheets).toEqual(['Manual Test Cases', 'Environments', 'Smoke Validation Rules']);
    expect(info.mergedCount).toBe(48);
    expect(info.freezePanes).toBe('C2');
    expect(info.headers[11]).toBe('Automation Status');
    expect(Object.keys(info.rows)).toHaveLength(31);
    for (let i = 1; i <= 31; i++) {
      const tcId = `TC_${String(i).padStart(2, '0')}`;
      expect(info.rows[tcId], `Missing ${tcId} row in Excel workbook`).toBeDefined();
      expect(info.rows[tcId][11]).toBe('Automated');
    }
    expect(info.rows['TC_32']).toBeUndefined();
  });

  test('[Excel][Mapping] extracts and aggregates TC statuses from spec titles, E2E steps, and serial skips', () => {
    expect(extractTcIds('[TS_04][TC_10] @smoke [Smoke Rule 1.A.1]')).toEqual(['TC_10']);
    expect(extractTcIds('[TC_22][TC_23] Verify Invoice')).toEqual(['TC_22', 'TC_23']);

    const e2eMidFail = extractTestTcStatuses({
      title: '[E2E][TS_03-TS_04] Book Hair Cut and verify popup',
      status: 'failed',
      steps: [
        { title: '[TC_04] Open New Appointment', category: 'test.step', hasError: false },
        { title: '[TC_05] Select client', category: 'test.step', hasError: false },
        { title: '[TC_10] [Smoke Rule 1.A.1] Processing check', category: 'test.step', hasError: true },
      ],
    });
    expect(e2eMidFail).toEqual({
      TC_04: 'Passed',
      TC_05: 'Passed',
      TC_10: 'Failed',
    });

    const e2eSerialSkipped = extractTestTcStatuses({
      title: '[E2E][TS_08] Verify Sales List',
      status: 'skipped',
      steps: [],
    });
    expect(e2eSerialSkipped).toEqual({
      TC_24: 'Skipped',
      TC_25: 'Skipped',
    });

    const aggregated = aggregateTcResults([
      { title: '[TS_01][TC_01] Login UI', status: 'passed' },
      { title: '[TS_01][TC_01] Login UI duplicate check', status: 'failed' },
      { title: '[TS_05][TC_16] Service List check', status: 'skipped' },
    ]);
    expect(aggregated).toEqual({
      TC_01: 'Failed',
      TC_16: 'Skipped',
    });
  });

  test('[Excel][Updater] appends per-server env+date columns and disambiguates same-day re-runs without overwriting', ({}, testInfo) => {
    const tempWorkbook = testInfo.outputPath('Miosalon-Smoke-Copy.xlsx');
    prepareCleanTempWorkbook(tempWorkbook);

    const qaRes = runTcExcelUpdate({
      excelPath: tempWorkbook,
      mode: 'append-execution',
      envName: 'QA',
      dateLabel: '07 Dec, 2026',
      timeLabel: '2:30 PM',
      resultsByTc: {
        TC_01: 'Passed',
        TC_02: 'Passed',
        TC_16: 'Failed',
      },
    });
    expect(qaRes.executionColumn?.header).toBe('QA - 07 Dec, 2026');

    const devRes = runTcExcelUpdate({
      excelPath: tempWorkbook,
      mode: 'append-execution',
      envName: 'Dev',
      dateLabel: '07 Dec, 2026',
      timeLabel: '2:45 PM',
      resultsByTc: {
        TC_01: 'Passed',
        TC_16: 'Passed',
      },
    });
    expect(devRes.executionColumn?.header).toBe('Dev - 07 Dec, 2026');

    const qaRerunRes = runTcExcelUpdate({
      excelPath: tempWorkbook,
      mode: 'append-execution',
      envName: 'QA',
      dateLabel: '07 Dec, 2026',
      timeLabel: '3:00 PM',
      resultsByTc: {
        TC_01: 'Passed',
        TC_16: 'Passed',
      },
    });
    expect(qaRerunRes.executionColumn?.header).toBe('QA - 07 Dec, 2026 (3:00 PM)');

    const info = inspectWorkbookViaPython(tempWorkbook);
    expect(info.headers.slice(11)).toEqual([
      'Automation Status',
      'QA - 07 Dec, 2026',
      'Dev - 07 Dec, 2026',
      'QA - 07 Dec, 2026 (3:00 PM)',
    ]);
    expect(info.rows['TC_01'].slice(11)).toEqual(['Automated', 'Passed', 'Passed', 'Passed']);
    expect(info.rows['TC_16'].slice(11)).toEqual(['Automated', 'Failed', 'Passed', 'Passed']);
    expect(info.rows['TC_31'].slice(11)).toEqual(['Automated', 'Not Run', 'Not Run', 'Not Run']);
    expect(info.mergedCount).toBe(48);
  });

  test('[Excel][Reporter] ignores unit tests, respects final retries, and writes server execution column on non-unit runs', ({}, testInfo) => {
    const tempWorkbook = testInfo.outputPath('Reporter-Copy.xlsx');
    prepareCleanTempWorkbook(tempWorkbook);

    // 1. Running only `unit` project tests must NOT modify the workbook
    const unitReporter = new ExcelStatusReporter({
      excelPath: tempWorkbook,
      envKey: 'qa',
    });
    const mockConfig = { metadata: { env: 'qa' } } as unknown as FullConfig;
    const mockSuite = {} as Suite;

    unitReporter.onBegin(mockConfig, mockSuite);
    unitReporter.onTestEnd(
      makeMockTestCase({ id: 'u1', title: '[Stage1][Config]', projectName: 'unit' }),
      { status: 'passed', steps: [] } as unknown as TestResult
    );
    unitReporter.onEnd({ status: 'passed' } as FullResult);

    const afterUnit = inspectWorkbookViaPython(tempWorkbook);
    expect(afterUnit.headers.slice(11)).toEqual(['Automation Status']);

    // 2. Running `chromium` tests appends `<Env> - <Date>` and resolves retries properly
    const serverReporter = new ExcelStatusReporter({
      excelPath: tempWorkbook,
      envKey: 'prod',
    });
    const expectedDate = formatExecutionDateTime(new Date()).dateLabel;

    serverReporter.onBegin({ metadata: { env: 'prod' } } as unknown as FullConfig, mockSuite);
    // First attempt failed, retry attempt passed -> final outcome for TC_01 should be Passed
    serverReporter.onTestEnd(
      makeMockTestCase({ id: 't1', title: '[TS_01][TC_01] @smoke Login controls', projectName: 'chromium' }),
      { status: 'failed', steps: [] } as unknown as TestResult
    );
    serverReporter.onTestEnd(
      makeMockTestCase({ id: 't1', title: '[TS_01][TC_01] @smoke Login controls', projectName: 'chromium' }),
      { status: 'passed', steps: [] } as unknown as TestResult
    );
    // E2E test with step-level TC results
    serverReporter.onTestEnd(
      makeMockTestCase({ id: 't2', title: '[E2E][TS_05] Service List', projectName: 'chromium' }),
      {
        status: 'failed',
        steps: [
          makeMockStep({ title: '[TC_15] Open Service List', hasError: false }),
          makeMockStep({ title: '[TC_16] [Smoke Rule 1.B.1] Paid Status check', hasError: true }),
        ],
      } as unknown as TestResult
    );
    serverReporter.onEnd({ status: 'failed' } as FullResult);

    const afterServer = inspectWorkbookViaPython(tempWorkbook);
    expect(afterServer.headers.slice(11)).toEqual([
      'Automation Status',
      `Prod - ${expectedDate}`,
    ]);
    expect(afterServer.rows['TC_01'][12]).toBe('Passed');
    expect(afterServer.rows['TC_15'][12]).toBe('Passed');
    expect(afterServer.rows['TC_16'][12]).toBe('Failed');
    expect(afterServer.rows['TC_17'][12]).toBe('Not Run');
    expect(afterServer.rows['TC_32']).toBeUndefined();
  });
});
