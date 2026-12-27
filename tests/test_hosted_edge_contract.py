"""Contract tests for the hosted Supabase Edge Function (`examboost-data`).

1. Static parity checks (always run): every API path the frontend calls must be handled by the
   hosted Edge Function, version metadata must match the local server, and the shared domain
   helpers must stay adjacent to the Edge Function.
2. End-to-end contract harness (runs when Node.js >= 22.6 is available): drives the real Edge
   handler against an in-memory PostgREST + ai-auth + bank/K12 asset stub using fixtures sliced
   from the repo's real data files.
"""
from __future__ import annotations

import re
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EDGE = ROOT / "supabase" / "functions" / "examboost-data" / "index.ts"
HARNESS = ROOT / "tests" / "examboost-edge-harness.mjs"
APP_JS = ROOT / "app" / "static" / "app.js"


def _node_binary() -> str | None:
    node = shutil.which("node")
    if not node:
        return None
    try:
        result = subprocess.run([node, "-v"], capture_output=True, text=True, timeout=10)
    except Exception:
        return None
    match = re.match(r"v(\d+)\.(\d+)", result.stdout.strip())
    if not match:
        return None
    major, minor = int(match.group(1)), int(match.group(2))
    if major > 22 or (major == 22 and minor >= 6):
        return node
    return None


class HostedEdgeStaticParityTests(unittest.TestCase):
    def test_every_frontend_api_path_is_handled_by_edge(self):
        edge = EDGE.read_text(encoding="utf-8")
        frontend = APP_JS.read_text(encoding="utf-8")
        paths = sorted(set(re.findall(r"""['"`](/api/[^'"`?${]*)""", frontend)))
        self.assertGreater(len(paths), 40)
        missing = [p for p in paths if p != "/api/" and p.rstrip("/") not in edge and p not in edge]
        self.assertEqual(missing, [], f"frontend API paths missing from hosted Edge: {missing}")

    def test_version_metadata_matches_local_server(self):
        edge = EDGE.read_text(encoding="utf-8")
        self.assertIn('version: "4.0.2"', edge)
        self.assertNotIn('version: "1.0.0"', edge)
        server = (ROOT / "app" / "server.py").read_text(encoding="utf-8")
        self.assertIn('VERSION = "4.0.2"', server)

    def test_edge_bundles_domain_and_ai_modules(self):
        edge = EDGE.read_text(encoding="utf-8")
        self.assertIn('from "./domain.mjs"', edge)
        self.assertIn('from "./ai.mjs"', edge)
        for name in ("domain.mjs", "ai.mjs"):
            self.assertTrue((EDGE.parent / name).is_file(), name)

    def test_v4_routes_present(self):
        edge = EDGE.read_text(encoding="utf-8")
        for needle in (
            'route === "/api/facets"',
            'route === "/api/paper/blueprint"',
            'route === "/api/mistakes/update"',
            'route === "/api/paper/assemble"',
            'route === "/api/review/submit"',
            'url.searchParams.get("action") === "import"',
            'route === "/api/export"',
        ):
            self.assertIn(needle, edge)


class HostedEdgeContractHarnessTests(unittest.TestCase):
    def test_node_contract_harness(self):
        node = _node_binary()
        if node is None:
            self.skipTest("Node.js >= 22.6 is required to execute the TypeScript Edge Function harness")
        result = subprocess.run(
            [node, str(HARNESS)], cwd=str(ROOT), capture_output=True, text=True, timeout=180,
        )
        self.assertEqual(
            result.returncode, 0,
            f"ExamBoost hosted Edge harness failed:\nSTDOUT:\n{result.stdout[-2000:]}\nSTDERR:\n{result.stderr[-2000:]}",
        )
        self.assertIn("hosted Edge contract checks passed", result.stdout)


if __name__ == "__main__":
    unittest.main()