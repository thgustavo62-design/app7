"""Read the provider's native XLSX. Writes cells to the child stdout pipe only."""
import io
import json
import pathlib
import sys
import warnings
import zipfile

import openpyxl

MAX_FILE = 24_000_000
MAX_EXPANDED = 96_000_000
MAX_ROWS = 100_001
MAX_COLUMNS = 64


def grid(path):
    if not 0 < path.stat().st_size <= MAX_FILE:
        raise ValueError("size")
    with zipfile.ZipFile(path) as archive:
        entries = archive.infolist()
        if (len(entries) > 100 or sum(e.file_size for e in entries) > MAX_EXPANDED
                or any(e.flag_bits & 1 for e in entries)):
            raise ValueError("archive")
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        book = openpyxl.load_workbook(io.BytesIO(path.read_bytes()), read_only=True, data_only=True, keep_links=False)
    try:
        if len(book.worksheets) != 1:
            raise ValueError("worksheets")
        sheet = book.worksheets[0]
        if ((sheet.max_row or 0) > MAX_ROWS
                or (sheet.max_column or 0) > MAX_COLUMNS):
            raise ValueError("dimensions")
        # Don't trust an underspecified dimension record from the workbook.
        sheet.reset_dimensions()
        rows = []
        for row in sheet.iter_rows(values_only=True):
            if len(rows) >= MAX_ROWS or len(row) > MAX_COLUMNS:
                raise ValueError("dimensions")
            vals = []
            for v in row:
                if isinstance(v, str) and len(v) > 4096:
                    raise ValueError("cell")
                vals.append(v if isinstance(v, (str, int, float, bool)) else None)
            if any(v is not None and v != "" for v in vals):
                rows.append(vals)
        return rows
    finally:
        book.close()


if __name__ == "__main__":
    try:
        sys.stdout.write(json.dumps(grid(pathlib.Path(sys.argv[1])), allow_nan=False, ensure_ascii=False))
    except Exception:
        sys.exit(2)  # Never print workbook contents or exceptions that could contain them.
