import shutil
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP_DIR = ROOT / "app"
sys.path.insert(0, str(APP_DIR))
sys.path.insert(0, str(ROOT / "scripts"))

import edata
from validate_backup import find_sensitive_keys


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

    def test_backup_validator_rejects_credential_like_fields(self):
        found = find_sensitive_keys({
            "profile": {"apiKey": "secret"},
            "notes": [{"text": "ordinary prose", "token_count": 4}],
        })
        self.assertEqual(found, ["$.profile.apiKey"])

    def test_canonical_json_matches_ecmascript_number_format(self):
        value = {"n": 1.0, "tiny": 1e-7, "large": 1e20, "zero": -0.0}
        self.assertEqual(
            edata.canonical_json(value),
            '{"large":100000000000000000000,"n":1,"tiny":1e-7,"zero":0}',
        )

    @unittest.skipUnless(shutil.which("node"), "Node.js is needed for cross-runtime checksum test")
    def test_canonical_json_matches_javascript(self):
        value = {
            "n": 1.0, "tiny": 1e-7, "large": 1e20, "zero": -0.0,
            "中文": {"😀": "ok", "a": [True, None, 0.000001]},
        }
        canonical = edata.canonical_json(value)
        script = r"""
let input = "";
for await (const chunk of process.stdin) input += chunk;
const encode = (value) => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(encode).join(",") + "]";
  return "{" + Object.keys(value).sort().map(
    (key) => JSON.stringify(key) + ":" + encode(value[key])
  ).join(",") + "}";
};
if (encode(JSON.parse(input)) !== input) process.exit(1);
"""
        result = subprocess.run(
            ["node", "--input-type=module", "-e", script],
            input=canonical, text=True, capture_output=True, check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == "__main__":
    unittest.main()
