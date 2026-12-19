"""Build a reproducible, dependency-free GitHub Actions reviewer archive."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo
import sys

root = Path(__file__).resolve().parents[2]
files = (
    ".github/workflows/codenith-review.yml",
    "build/codenith/review-pr.cjs",
    "build/codenith/review-model.cjs",
    "build/codenith/publish-pr.cjs",
    "build/codenith/REVIEW.md",
    "build/codenith/review-benchmark.cjs",
    "test/codenith/prReview.test.cjs",
    "test/codenith/modelReview.test.cjs",
    "LICENSE.txt",
)
with ZipFile(sys.argv[1], "x") as archive:
    for path in files:
        name = "build/codenith/review-LICENSE.txt" if path == "LICENSE.txt" else path
        info = ZipInfo(name)
        info.external_attr = 0o100644 << 16
        archive.writestr(info, (root / path).read_bytes().replace(b"\r\n", b"\n"))
