"""Read-only evaluator diagnostics, one record per captured batch log."""
import json
import sys
from pathlib import Path


def counts(path):
    with path.open(encoding="utf-8", errors="replace") as stream:
        errors = [line for line in stream if "Unexpected error in task evaluator:" in line]
    return dict(log=path.name, evaluator_errors=len(errors),
                rejected_judge=sum("BadRequestError" in s and "gpt-4-1106-preview" in s
                                   and "Using score = 0.0" in s for s in errors))


if __name__ == "__main__":
    print(json.dumps([counts(Path(p)) for p in sys.argv[1:]], indent=2))
