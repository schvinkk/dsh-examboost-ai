import hashlib
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app"))
sys.path.insert(0, str(ROOT / "scripts"))

import edata
from validate_backup import validate


def make_payload():
    datasets = {
        name[:-5]: {"fixture": name}
        for name in edata.ALL_DATA_FILES
    }
    canonical = json.dumps(
        datasets, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    ).encode("utf-8")
    return {
        "app": "ExamBoost",
        "format_version": 2,
        "dataset_count": len(datasets),
        "dataset_names": sorted(datasets),
        "dataset_counts": {key: len(value) for key, value in datasets.items()},
        "sha256": hashlib.sha256(canonical).hexdigest(),
        "datasets": datasets,
    }


class BackupValidationTests(unittest.TestCase):
    def test_accepts_complete_backup(self):
        self.assertEqual(validate(make_payload()), [])

    def test_rejects_missing_dataset(self):
        payload = make_payload()
        del payload["datasets"]["reports"]
        self.assertTrue(any("数据集不完整" in item for item in validate(payload)))

    def test_rejects_tampered_payload(self):
        payload = make_payload()
        payload["datasets"]["stats"]["fixture"] = "tampered"
        self.assertTrue(any("SHA-256" in item for item in validate(payload)))

    def test_rejects_secrets_dataset(self):
        payload = make_payload()
        payload["datasets"]["llm_config"] = {"api_key": "must-not-be-here"}
        self.assertTrue(any("llm_config" in item for item in validate(payload)))


if __name__ == "__main__":
    unittest.main()
