"""在 PAD 或大屏的应用根目录中，只读核对构建产物中的第三方声明。"""
import argparse
import json
import sys
from pathlib import Path


# 与大屏 Vite 插件的输出顺序一致。固定必需的原文，防止构建漏掉一段仍然通过。
SCREEN_FILES = (
    "three/LICENSE",
    "echarts/NOTICE",
    "echarts/LICENSE",
    "zrender/LICENSE",
    "tslib/LICENSE.txt",
    "@fontsource/barlow-semi-condensed/LICENSE",
)


def read(path):
    if not path.is_file() or path.is_symlink():
        raise RuntimeError(f"缺少普通文件 {path}")
    data = path.read_bytes()
    if not data.strip():
        raise RuntimeError(f"文件为空 {path}")
    return data


def metadata(path):
    try:
        value = json.loads(read(path))
    except ValueError as exc:
        raise RuntimeError(f"无法解析 {path}") from exc
    if not isinstance(value, dict):
        raise RuntimeError(f"无效的包信息 {path}")
    return value


def check_pad(root):
    name = "THIRD-PARTY-NOTICES.txt"
    if read(root / "public" / name) != read(root / "dist" / name):
        raise RuntimeError(f"dist/{name} 与 public/{name} 字节不一致")


def check_screen(root):
    built = read(root / "dist/licenses.txt")
    packages = metadata(root / "package-lock.json").get("packages")
    if not isinstance(packages, dict):
        raise RuntimeError("package-lock.json 缺少 packages，无法核对大屏依赖版本")
    offset = 0
    for source in SCREEN_FILES:
        name, filename = source.rsplit("/", 1)
        key = f"node_modules/{name}"
        locked = packages.get(key)
        version = locked.get("version") if isinstance(locked, dict) else None
        if not isinstance(version, str) or not version.strip():
            raise RuntimeError(f"package-lock.json 缺少 {name} 的锁定版本")
        package = metadata(root / key / "package.json")
        if package.get("name") != name or package.get("version") != version:
            raise RuntimeError(f"{name} 实装包名或版本与锁文件不一致")
        # Vite 在每段原文前加标题、末尾加换行，再用换行拼接。保留原文中的 CRLF。
        text = read(root / key / filename)
        part = (b"\n" if offset else b"") + f"=== {source} ===\n\n".encode() + text + b"\n"
        if not built.startswith(part, offset):
            raise RuntimeError(f"dist/licenses.txt 在 {source} 处与依赖原文或构建格式不一致")
        offset += len(part)
    if offset != len(built):
        raise RuntimeError("dist/licenses.txt 含未核对的额外内容，请检查大屏构建定义")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", choices=("pad", "screen"))
    app = parser.parse_args().app
    try:
        if app == "pad":
            check_pad(Path("."))
        else:
            check_screen(Path("."))
    except (OSError, RuntimeError) as exc:
        print(f"{app} 第三方许可核对失败 · {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
