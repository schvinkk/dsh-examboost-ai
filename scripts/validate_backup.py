#!/usr/bin/env python3
"""Validate an ExamBoost format_version=2 backup without importing or modifying data."""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path
import sys

APP_DIR = Path(__file__).resolve().parents[1] / "app"
sys.path.insert(0, str(APP_DIR))
import edata  # noqa: E402


SENSITIVE_KEYS = {
    "api_key", "secret", "secret_key", "client_secret", "password", "passphrase",
    "token", "access_token", "refresh_token", "authorization", "cookie",
    "service_role", "service_role_key", "private_key",
}


def find_sensitive_keys(value, path="$") -> list[str]:
    found: list[str] = []
    if isinstance(value, dict):
        for key, item in value.items():
            normalized = re.sub(r"[^a-z0-9]+", "_", re.sub(r"([a-z0-9])([A-Z])", r"\\1_\\2", str(key)).lower())
            if normalized in SENSITIVE_KEYS:
                found.append(f"{path}.{key}")
            found.extend(find_sensitive_keys(item, f"{path}.{key}"))
    elif isinstance(value, list):
        for index, item in enumerate(value):
            found.extend(find_sensitive_keys(item, f"{path}[{index}]"))
    return found


def validate(payload: dict) -> list[str]:
    errors: list[str] = []
    if payload.get("app") != "ExamBoost":
        errors.append("不是 ExamBoost 备份文件")
    if payload.get("format_version") != 2:
        errors.append("只支持 format_version=2 的完整备份")
    datasets = payload.get("datasets")
    if not isinstance(datasets, dict):
        return errors + ["缺少 datasets 对象"]

    expected = {name[:-5] for name in edata.ALL_DATA_FILES}
    actual = set(datasets)
    if actual != expected:
        missing = sorted(expected - actual)
        extra = sorted(actual - expected)
        errors.append(f"数据集不完整：缺少={missing}，多余={extra}")
    if "llm_config" in datasets:
        errors.append("备份中意外包含 llm_config，拒绝继续")
    sensitive_fields = find_sensitive_keys(datasets)
    if sensitive_fields:
        errors.append(f"检测到疑似凭据字段：{sensitive_fields[:20]}")

    names = sorted(actual)
    if payload.get("dataset_names") != names:
        errors.append("dataset_names 与实际数据集不一致")
    if payload.get("dataset_count") != len(actual):
        errors.append("dataset_count 与实际数据集数量不一致")

    expected_counts = {
        key: len(value) if isinstance(value, (list, dict)) else (0 if value is None else 1)
        for key, value in datasets.items()
    }
    if payload.get("dataset_counts") != expected_counts:
        errors.append("dataset_counts 与实际数据量不一致")

    canonical = edata.canonical_json(datasets).encode("utf-8")
    digest = hashlib.sha256(canonical).hexdigest()
    if payload.get("sha256") != digest:
        errors.append("SHA-256 校验失败：文件可能损坏或被修改")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("backup", type=Path, help="备份 JSON 文件路径")
    args = parser.parse_args()
    try:
        payload = json.loads(args.backup.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        print(f"读取备份失败：{exc}", file=sys.stderr)
        return 2
    if not isinstance(payload, dict):
        print("备份根节点必须是 JSON 对象", file=sys.stderr)
        return 2

    errors = validate(payload)
    if errors:
        for error in errors:
            print(f"FAIL: {error}", file=sys.stderr)
        return 1
    print("PASS: ExamBoost 完整备份校验通过")
    print(f"数据集数量：{payload['dataset_count']}")
    print(f"导出时间：{payload.get('exported', '未知')}")
    print(f"SHA-256：{payload['sha256']}")
    for key in payload["dataset_names"]:
        print(f"  {key}: {payload['dataset_counts'][key]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
