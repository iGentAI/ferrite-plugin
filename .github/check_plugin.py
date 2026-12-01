"""Check the public plugin with Python 3.11 or later, from any working directory."""
import json
from pathlib import Path
import re
import tomllib

ROOT = Path(__file__).resolve().parents[1]
SKILL = ROOT / "skills/ferrite"
ENDPOINT = "https://mcp.ferrite.cloud/mcp"
PLATFORMS = ("darwin-arm64", "linux-arm64", "linux-x86_64")


def document(path):
    return json.loads((ROOT / path).read_text())


def require(condition, message):
    if not condition:
        raise ValueError(message)


def require_file(base, name):
    path = base / name
    require(not Path(name).is_absolute() and base in path.resolve().parents, f"outside plugin: {name}")
    require(path.is_file() and not path.is_symlink(), f"missing regular file: {name}")
    return path


def main():
    version = (ROOT / "VERSION").read_text().strip()
    require(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version), "invalid VERSION")
    portable = document("plugin.json")
    claude = document(".claude-plugin/plugin.json")
    cursor = document(".cursor-plugin/plugin.json")
    antigravity = document(".antigravity-plugin/plugin.json")
    gemini = document("gemini-extension.json")
    registry = document("server.json")
    for manifest in (portable, claude, cursor, antigravity, gemini, registry):
        require(manifest["version"] == version, f"{manifest['name']} version differs from VERSION")
    for manifest in (portable, claude, cursor, antigravity):
        require(manifest["name"] == "ferrite" and manifest["license"] == "MIT", "name or license differs")

    require(document(".claude-plugin/marketplace.json")["plugins"][0]["source"] == "./", "Claude marketplace root")
    require(document(".agents/plugins/marketplace.json")["plugins"][0]["source"] == {"source": "local", "path": "./"}, "Codex marketplace root")
    for path, key, transport in (("mcp.json", "url", "streamable-http"), (".mcp.json", "url", "http"), ("mcp_config.json", "serverUrl", None), ("gemini-extension.json", "url", "http")):
        expected = {key: ENDPOINT}
        if transport:
            expected["type"] = transport
        require(document(path)["mcpServers"] == {"ferrite": expected}, f"{path} hosted MCP configuration")
    require(registry["remotes"] == [{"type": "streamable-http", "url": ENDPOINT}], "MCP Registry endpoint")

    openai = portable["extensions"]["com.openai"]
    require(set(openai) == {"interface"}, "public OpenAI listing fields")
    listing = openai["interface"]
    for name in (listing["composerIcon"], listing["logo"], claude["icon"], cursor["logo"], antigravity["logo"], gemini["contextFileName"]):
        require_file(ROOT, name)

    skill = require_file(SKILL, "SKILL.md").read_text()
    references = set(re.findall(r"\breferences/[\w./-]+\.md\b", skill))
    require(references == {p.relative_to(SKILL).as_posix() for p in (SKILL / "references").glob("*.md")} and references, "skill reference inventory")
    required = {"auth-workflows", "cli-workflows", "mcp-core-rules", "mcp-operations", "surface-routing", "troubleshooting"}
    require({f"references/{name}.md" for name in required} <= references, "missing shared skill reference")
    for name in references:
        require_file(SKILL, name)
    require("starters/page-app/" in skill, "missing bundled starter reference")
    starter = SKILL / "starters/page-app"
    name = tomllib.loads(require_file(starter, "Cargo.toml").read_text())["package"]["name"]
    require(json.loads(require_file(starter, "spec.json").read_text())["applications"][0]["name"] == name, "starter package and spec names differ")
    require_file(starter, "src/main.rs")
    for name in ("check-cli.sh", "install-cli.sh", "uninstall-cli.sh"):
        path = require_file(SKILL, "scripts/" + name)
        require(path.stat().st_mode & 0o111, f"script is not executable: {name}")
    names = []
    for line in require_file(SKILL, "scripts/SHA256SUMS").read_text().splitlines():
        row = re.fullmatch(r"[a-f0-9]{64}  (\S+)", line)
        require(row, "invalid archive checksum")
        names.append(row[1])
    require(sorted(names) == [f"ferrite-cli-{version}-{p}.tar.gz" for p in PLATFORMS], "CLI archive version or platform differs")

    # Directory & client limits: prevent regressions (e.g. >256 KiB notices or broken HTTPS installer).
    require(len(skill.encode("utf-8")) <= 24_000, "SKILL.md exceeds Antigravity 24,000-byte limit")
    installer_text = require_file(SKILL, "scripts/install-cli.sh").read_text()
    require("https://downloads.ferrite.cloud/releases/$VERSION/" in installer_text, "install-cli.sh must download from downloads.ferrite.cloud when no local archive is bundled")
    require(not (ROOT / "THIRD-PARTY-NOTICES.txt").exists(), "CLI THIRD-PARTY-NOTICES.txt belongs in iGentAI/ferrite-cli, not the plugin (>256 KiB directory cap)")
    plugin_files = []
    for path in ROOT.rglob("*"):
        rel = path.relative_to(ROOT).as_posix()
        if rel == ".git" or rel.startswith(".git/") or rel == ".github" or rel.startswith(".github/"):
            continue
        require(not path.is_symlink(), f"symlink not allowed in plugin: {rel}")
        require(path.name not in {".DS_Store", "Thumbs.db", "desktop.ini", "__MACOSX"}, f"system file not allowed: {rel}")
        if path.is_file():
            plugin_files.append((rel, path))
    require(len(plugin_files) <= 512, f"plugin exceeds 512-file directory limit ({len(plugin_files)})")
    for rel, path in plugin_files:
        if not re.search(r"\.(png|jpe?g|gif|webp|svg|woff2?|ttf|otf)$", rel, re.IGNORECASE):
            size = path.stat().st_size
            require(size <= 256 * 1024, f"{rel} is {size} bytes; exceeds 256 KiB directory limit")

    print(f"Ferrite plugin {version}: manifests, hosted MCP configuration, icons, skill, starter, directory limits and archive pins verified")


if __name__ == "__main__":
    main()
