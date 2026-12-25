import sys
import unittest
from pathlib import Path

APP_DIR = Path(__file__).resolve().parents[1] / "app"
sys.path.insert(0, str(APP_DIR))

import edata


class MemoryStore:
    def __init__(self):
        self.loaded = []

    def load(self, name):
        self.loaded.append(name)
        return {"source": name}


class ExportContractTests(unittest.TestCase):
    def test_export_contains_every_user_dataset(self):
        store = MemoryStore()
        datasets = edata.export_datasets(store)

        expected = {name[:-5] for name in edata.ALL_DATA_FILES}
        self.assertEqual(set(datasets), expected)
        self.assertEqual(set(store.loaded), set(edata.ALL_DATA_FILES))
        self.assertEqual(len(datasets), 19)

    def test_export_excludes_llm_credentials_file(self):
        datasets = edata.export_datasets(MemoryStore())
        self.assertNotIn("llm_config", datasets)
        self.assertNotIn(edata.F_LLM, edata.ALL_DATA_FILES)

    def test_canonical_json_matches_ecmascript_number_format(self):
        value = {"n": 1.0, "tiny": 1e-7, "large": 1e20, "zero": -0.0}
        self.assertEqual(
            edata.canonical_json(value),
            '{"large":100000000000000000000,"n":1,"tiny":1e-7,"zero":0}',
        )


if __name__ == "__main__":
    unittest.main()
