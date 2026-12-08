#!/usr/bin/env python3
"""Updates Miosalon Smoke test TC.xlsx with Automation Status and per-execution environment/date columns."""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from typing import Any, Dict, Optional

import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

DEFAULT_SHEET_NAME = "Manual Test Cases"
TC_ID_PATTERN = re.compile(r"\bTC_(\d+)\b", re.IGNORECASE)
TEST_CALL_PATTERN = re.compile(
    r"""\btest(?:\.(skip|fixme|only))?\s*\(\s*(['"`])((?:\\.|(?!\2).)*?)\2""",
    re.DOTALL,
)

THIN_BORDER_SIDE = Side(style="thin", color="00CBD5E1")
CELL_BORDER = Border(
    left=THIN_BORDER_SIDE,
    right=THIN_BORDER_SIDE,
    top=THIN_BORDER_SIDE,
    bottom=THIN_BORDER_SIDE,
)

HEADER_FILL = PatternFill(fill_type="solid", fgColor="001E3A8A")
HEADER_FONT = Font(name="Calibri", size=11, bold=True, color="FFFFFFFF")
HEADER_ALIGNMENT = Alignment(horizontal="center", vertical="center", wrap_text=True)
BODY_ALIGNMENT = Alignment(horizontal="center", vertical="center", wrap_text=True)

STATUS_STYLES: Dict[str, tuple[str, str, bool]] = {
    # Automation Status values
    "Automated": ("00DCFCE7", "00166534", True),
    "Skipped (Policy)": ("00F1F5F9", "00475569", True),
    "Not Automated": ("00FEE2E2", "00991B1B", True),
    # Execution Status values
    "Passed": ("00DCFCE7", "00166534", True),
    "Failed": ("00FEE2E2", "00991B1B", True),
    "Timed Out": ("00FEE2E2", "00991B1B", True),
    "Interrupted": ("00FEE2E2", "00991B1B", True),
    "Skipped": ("00FEF3C7", "0092400E", True),
    "Not Run": ("00F1F5F9", "0064748B", False),
}


def normalize_tc_id(raw_value: Any) -> Optional[str]:
    if raw_value is None:
        return None
    match = TC_ID_PATTERN.search(str(raw_value).strip())
    if not match:
        return None
    return f"TC_{match.group(1).zfill(2)}"


def discover_automation_status_from_tests(tests_dir: str) -> Dict[str, str]:
    status_map: Dict[str, str] = {}
    if not os.path.isdir(tests_dir):
        return status_map

    for root, dirs, files in os.walk(tests_dir):
        dirs[:] = [d for d in sorted(dirs) if d != "unit"]
        for fname in sorted(files):
            if not fname.endswith(".spec.ts"):
                continue
            fpath = os.path.join(root, fname)
            with open(fpath, "r", encoding="utf-8") as f:
                content = f.read()
            for match in TEST_CALL_PATTERN.finditer(content):
                modifier = match.group(1)
                title = match.group(3)
                tc_ids = [f"TC_{m.group(1).zfill(2)}" for m in TC_ID_PATTERN.finditer(title)]
                if not tc_ids:
                    continue
                derived = "Automated"
                if modifier in ("skip", "fixme"):
                    snippet = content[match.start() : match.start() + 450]
                    derived = "Skipped (Policy)" if re.search(r"policy", snippet, re.IGNORECASE) else "Skipped"
                for tc_id in tc_ids:
                    if status_map.get(tc_id) != "Automated":
                        status_map[tc_id] = derived
    return status_map


def apply_header_style(cell: openpyxl.cell.cell.Cell) -> None:
    cell.fill = HEADER_FILL
    cell.font = HEADER_FONT
    cell.border = CELL_BORDER
    cell.alignment = HEADER_ALIGNMENT


def apply_status_style(cell: openpyxl.cell.cell.Cell, status_value: str) -> None:
    fg_color, font_color, is_bold = STATUS_STYLES.get(
        status_value, ("00FFFFFF", "001E293B", False)
    )
    cell.fill = PatternFill(fill_type="solid", fgColor=fg_color)
    cell.font = Font(name="Calibri", size=10, bold=is_bold, color=font_color)
    cell.border = CELL_BORDER
    cell.alignment = BODY_ALIGNMENT


def find_last_header_col(ws: openpyxl.worksheet.worksheet.Worksheet) -> int:
    last_col = 0
    for col in range(1, ws.max_column + 1):
        val = ws.cell(1, col).value
        if val is not None and str(val).strip() != "":
            last_col = col
    return last_col


def find_header_col(
    ws: openpyxl.worksheet.worksheet.Worksheet, header_name: str, last_col: int
) -> Optional[int]:
    target = header_name.strip().lower()
    for col in range(1, last_col + 1):
        val = ws.cell(1, col).value
        if val is not None and str(val).strip().lower() == target:
            return col
    return None


def resolve_unique_execution_header(
    ws: openpyxl.worksheet.worksheet.Worksheet,
    last_col: int,
    env_name: str,
    date_label: str,
    time_label: Optional[str] = None,
) -> str:
    existing = {
        str(ws.cell(1, col).value).strip().lower()
        for col in range(1, last_col + 1)
        if ws.cell(1, col).value is not None
    }
    base_header = f"{env_name.strip()} - {date_label.strip()}"
    if base_header.lower() not in existing:
        return base_header

    if time_label and time_label.strip():
        with_time = f"{base_header} ({time_label.strip()})"
        if with_time.lower() not in existing:
            return with_time
        counter = 2
        while True:
            candidate = f"{base_header} ({time_label.strip()} #{counter})"
            if candidate.lower() not in existing:
                return candidate
            counter += 1

    counter = 2
    while True:
        candidate = f"{base_header} (#{counter})"
        if candidate.lower() not in existing:
            return candidate
        counter += 1


def ensure_automation_status_column(
    ws: openpyxl.worksheet.worksheet.Worksheet,
    tc_col: int,
    automation_status_by_tc: Dict[str, str],
    overwrite_existing: bool,
) -> tuple[int, Dict[str, int]]:
    last_col = find_last_header_col(ws)
    auto_col = find_header_col(ws, "Automation Status", last_col)
    created = False

    if auto_col is None:
        expected_col = find_header_col(ws, "Expected Result", last_col)
        if expected_col is not None and expected_col < last_col:
            auto_col = expected_col + 1
            ws.insert_cols(auto_col, 1)
        else:
            auto_col = last_col + 1
        created = True

    header_cell = ws.cell(1, auto_col)
    header_cell.value = "Automation Status"
    apply_header_style(header_cell)
    col_letter = get_column_letter(auto_col)
    ws.column_dimensions[col_letter].width = max(
        float(ws.column_dimensions[col_letter].width or 0), 20.0
    )

    counts: Dict[str, int] = {}
    for row in range(2, ws.max_row + 1):
        tc_id = normalize_tc_id(ws.cell(row, tc_col).value)
        if not tc_id:
            continue
        cell = ws.cell(row, auto_col)
        existing_val = str(cell.value).strip() if cell.value is not None else ""
        if created or overwrite_existing or existing_val == "":
            new_val = automation_status_by_tc.get(tc_id, "Not Automated")
            cell.value = new_val
            apply_status_style(cell, new_val)
            counts[new_val] = counts.get(new_val, 0) + 1
        else:
            counts[existing_val] = counts.get(existing_val, 0) + 1

    return auto_col, counts


def append_execution_column(
    ws: openpyxl.worksheet.worksheet.Worksheet,
    tc_col: int,
    env_name: str,
    date_label: str,
    time_label: Optional[str],
    results_by_tc: Dict[str, str],
) -> tuple[int, str, Dict[str, int]]:
    last_col = find_last_header_col(ws)
    header_name = resolve_unique_execution_header(
        ws, last_col, env_name=env_name, date_label=date_label, time_label=time_label
    )
    exec_col = last_col + 1

    header_cell = ws.cell(1, exec_col)
    header_cell.value = header_name
    apply_header_style(header_cell)

    col_letter = get_column_letter(exec_col)
    ws.column_dimensions[col_letter].width = 22.0
    current_row1_height = float(ws.row_dimensions[1].height or 30.0)
    if len(header_name) > 20:
        ws.row_dimensions[1].height = max(current_row1_height, 34.0)
    else:
        ws.row_dimensions[1].height = max(current_row1_height, 30.0)

    counts: Dict[str, int] = {}
    for row in range(2, ws.max_row + 1):
        tc_id = normalize_tc_id(ws.cell(row, tc_col).value)
        if not tc_id:
            continue
        status_val = results_by_tc.get(tc_id, "Not Run")
        cell = ws.cell(row, exec_col)
        cell.value = status_val
        apply_status_style(cell, status_val)
        counts[status_val] = counts.get(status_val, 0) + 1

    return exec_col, header_name, counts


def atomic_save(wb: openpyxl.Workbook, excel_path: str) -> None:
    directory = os.path.dirname(os.path.abspath(excel_path)) or "."
    basename = os.path.basename(excel_path)
    tmp_path = os.path.join(directory, f".{basename}.tmp.{os.getpid()}.xlsx")
    try:
        wb.save(tmp_path)
        os.replace(tmp_path, excel_path)
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def process_request(payload: Dict[str, Any]) -> Dict[str, Any]:
    excel_path = os.path.abspath(payload["excelPath"])
    sheet_name = payload.get("sheetName") or DEFAULT_SHEET_NAME
    mode = payload.get("mode", "append-execution")
    automation_status_by_tc: Dict[str, str] = {
        k.upper(): v for k, v in (payload.get("automationStatusByTc") or {}).items()
    }
    overwrite_automation = bool(payload.get("overwriteAutomationStatus", False))

    if not os.path.exists(excel_path):
        raise FileNotFoundError(f"Workbook not found: {excel_path}")

    wb = openpyxl.load_workbook(excel_path)
    if sheet_name not in wb.sheetnames:
        raise ValueError(f'Sheet "{sheet_name}" not found in {excel_path}. Available: {wb.sheetnames}')

    ws = wb[sheet_name]
    last_col = find_last_header_col(ws)
    tc_col = find_header_col(ws, "Test Case ID", last_col)
    if tc_col is None:
        raise ValueError(f'Column "Test Case ID" not found in sheet "{sheet_name}".')

    auto_col, auto_counts = ensure_automation_status_column(
        ws,
        tc_col=tc_col,
        automation_status_by_tc=automation_status_by_tc,
        overwrite_existing=(mode == "sync-automation" or overwrite_automation),
    )

    response: Dict[str, Any] = {
        "excelPath": excel_path,
        "sheetName": sheet_name,
        "mode": mode,
        "automationStatusColumn": {
            "index": auto_col,
            "letter": get_column_letter(auto_col),
            "header": "Automation Status",
            "counts": auto_counts,
        },
    }

    if mode in ("append-execution", "sync-and-append"):
        env_name = payload.get("envName")
        date_label = payload.get("dateLabel")
        if not env_name or not date_label:
            raise ValueError('Both "envName" and "dateLabel" are required for execution column updates.')
        results_by_tc: Dict[str, str] = {
            k.upper(): v for k, v in (payload.get("resultsByTc") or {}).items()
        }
        exec_col, header_name, exec_counts = append_execution_column(
            ws,
            tc_col=tc_col,
            env_name=str(env_name),
            date_label=str(date_label),
            time_label=payload.get("timeLabel"),
            results_by_tc=results_by_tc,
        )
        response["executionColumn"] = {
            "index": exec_col,
            "letter": get_column_letter(exec_col),
            "header": header_name,
            "counts": exec_counts,
        }

    atomic_save(wb, excel_path)
    return response


def main() -> int:
    parser = argparse.ArgumentParser(description="Update MioSalon TC Excel workbook.")
    parser.add_argument("--input", help="Path to JSON payload file (reads stdin if omitted).")
    parser.add_argument(
        "--sync-from-tests",
        action="store_true",
        help="Scan tests/ (excluding unit/) and sync the Automation Status column.",
    )
    parser.add_argument(
        "--excel",
        default=os.path.join(
            os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
            "docs",
            "test-cases",
            "Miosalon Smoke test TC.xlsx",
        ),
        help="Path to the target Excel workbook (used with --sync-from-tests).",
    )
    parser.add_argument(
        "--tests-dir",
        default=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tests"),
        help="Path to the tests directory (used with --sync-from-tests).",
    )
    args = parser.parse_args()

    if args.sync_from_tests:
        payload = {
            "excelPath": args.excel,
            "mode": "sync-automation",
            "automationStatusByTc": discover_automation_status_from_tests(args.tests_dir),
        }
    elif args.input:
        with open(args.input, "r", encoding="utf-8") as f:
            payload = json.load(f)
    else:
        payload = json.load(sys.stdin)

    result = process_request(payload)
    print(json.dumps(result, indent=2 if args.sync_from_tests else None))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
