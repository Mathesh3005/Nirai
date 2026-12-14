from __future__ import annotations

import sys
from pathlib import Path

import pytest


def main() -> int:
    here = Path(__file__).resolve().parent
    exit_code = pytest.main([str(here / "test_conformance.py"), "-v"])
    if exit_code == 0:
        print("\nCONFORMANCE REPORT: PASS (5/5 criteria satisfied)")
    else:
        print("\nCONFORMANCE REPORT: FAIL")
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
