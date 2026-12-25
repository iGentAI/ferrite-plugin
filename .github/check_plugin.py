"""Check the public plugin with Python 3.11 or later, from any working directory."""
import hashlib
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


AGENT_PLUGIN_FIELDS = {"$schema", "name", "version", "description", "author", "homepage", "repository", "license", "keywords", "extensions"}
LOCK_FIELDS = {"pluginVersion", "agentPluginsSpecification", "skillVersion", "cliVersion", "mcpProtocolRevision", "mcpTransport", "sdkTwinSha256", "mcpEndpoint"}
RULE_TRIGGERS = {"always_on", "model_decision", "glob", "manual"}


def check_stdio(version, lock):
    """The stdio variant: Agent Plugins and Claude manifests that launch the bundled bridge."""
    portable = document("stdio/plugin.json")
    claude = document("stdio/.claude-plugin/plugin.json")
    require(set(portable) <= AGENT_PLUGIN_FIELDS, "stdio/plugin.json has a field outside the Agent Plugins manifest")
    require(portable.get("$schema") == "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json", "stdio/plugin.json Agent Plugins schema")
    for path, manifest in (("stdio/plugin.json", portable), ("stdio/.claude-plugin/plugin.json", claude)):
        require(manifest.get("name") == "ferrite" and manifest.get("license") == "MIT", f"{path} name or license differs")
        require(manifest.get("version") == version, f"{path} version differs from VERSION")
    shared = {key: value for key, value in portable.items() if key != "$schema"}
    require(shared == claude, "stdio/plugin.json and stdio/.claude-plugin/plugin.json describe different plugins")

    endpoint = lock.get("mcpEndpoint")
    expected_env = {"FERRITE_MCP_ENDPOINT": endpoint} if endpoint else None
    mcp = document("stdio/mcp.json")
    require(set(mcp) == {"$schema", "mcpServers"}, "stdio/mcp.json allows only $schema and mcpServers")
    require(mcp["$schema"] == "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json", "stdio/mcp.json Agent Plugins schema")
    server = dict(mcp["mcpServers"].get("ferrite") or {})
    require(set(mcp["mcpServers"]) == {"ferrite"}, "stdio/mcp.json declares a server other than ferrite")
    require(server.pop("env", None) == expected_env, "stdio/mcp.json env must carry only the locked MCP endpoint")
    require(server == {"type": "stdio", "command": "node", "args": ["./mcp/bridge.mjs"], "cwd": "${PLUGIN_ROOT}"}, "stdio/mcp.json must launch ./mcp/bridge.mjs with node from PLUGIN_ROOT")
    claude_mcp = document("stdio/.mcp.json")
    require(set(claude_mcp) == {"mcpServers"} and set(claude_mcp["mcpServers"]) == {"ferrite"}, "stdio/.mcp.json declares only the ferrite server")
    server = dict(claude_mcp["mcpServers"]["ferrite"])
    require(server.pop("env", None) == expected_env, "stdio/.mcp.json env must carry only the locked MCP endpoint")
    require(server == {"command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/mcp/bridge.mjs"]}, "stdio/.mcp.json must launch the bundled bridge")
    require_file(ROOT, "mcp/bridge.mjs")
    require_file(ROOT, "stdio/README.md")


def check_lock(version):
    lock = document("plugin-lock.json")
    require(set(lock) <= LOCK_FIELDS and LOCK_FIELDS - {"mcpEndpoint"} <= set(lock), "plugin-lock.json fields")
    for key in ("pluginVersion", "skillVersion", "cliVersion"):
        require(lock[key] == version, f"plugin-lock.json {key} differs from VERSION")
    require(lock["agentPluginsSpecification"] == "1.0.0", "plugin-lock.json Agent Plugins version")
    require(lock["mcpTransport"] == "stdio-translator", "plugin-lock.json MCP transport")
    revision = re.search(r'^const REVISION = "([0-9]{4}-[0-9]{2}-[0-9]{2})";$', require_file(ROOT, "mcp/bridge.mjs").read_text(), re.M)
    require(revision and lock["mcpProtocolRevision"] == revision[1], "plugin-lock.json MCP revision differs from the bridge's REVISION")
    require(re.fullmatch(r"[a-f0-9]{64}", lock["sdkTwinSha256"]), "plugin-lock.json sdkTwinSha256 must be a 64-hex SHA-256")
    if "mcpEndpoint" in lock:
        require(lock["mcpEndpoint"] == ENDPOINT, "plugin-lock.json pins an MCP endpoint other than the hosted one")
    setup = require_file(ROOT, "SETUP_RELEASE").read_text()
    require(re.fullmatch(rf"{re.escape(version)}-setup\.[1-9][0-9]*\n?", setup), "SETUP_RELEASE must be <VERSION>-setup.<n>")
    return lock


def check_rules(gemini):
    """rules/ferrite.md: the context file Gemini loads and the Antigravity/Windsurf rule."""
    rules = require_file(ROOT, "rules/ferrite.md").read_text()
    match = re.match(r"---\n(.*?)\n---\n", rules, re.S)
    require(match, "rules/ferrite.md needs YAML frontmatter")
    fields = {}
    for line in match[1].splitlines():
        key, sep, value = line.partition(":")
        require(sep and re.fullmatch(r"[a-z_]+", key), f"rules/ferrite.md frontmatter line: {line}")
        fields[key] = value.strip()
    require(set(fields) == {"trigger", "description"}, "rules/ferrite.md frontmatter has exactly trigger and description")
    require(fields["trigger"] in RULE_TRIGGERS, "rules/ferrite.md trigger is not a known rule trigger")
    require(len(fields["description"]) >= 20, "rules/ferrite.md needs a description")
    require(rules[match.end():].lstrip().startswith("# "), "rules/ferrite.md body starts with a heading")
    require(gemini["contextFileName"] == "rules/ferrite.md", "gemini-extension.json context file")
    for path in re.findall(r"`((?:skills|rules|mcp|lib|artifacts)/[\w./-]+)`", rules):
        target = ROOT / path
        require(target.resolve().is_relative_to(ROOT) and target.exists(), f"rules/ferrite.md cites a missing path: {path}")
    require(len(rules.encode("utf-8")) <= 12_000, "rules/ferrite.md exceeds the 12,000-character rule limit")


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
    check_stdio(version, check_lock(version))
    check_rules(gemini)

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
    # The signed CLI notices require manual directory review. Keep the exception
    # specific to the exact release file, including its size and contents.
    notices = require_file(ROOT, "THIRD-PARTY-NOTICES.txt")
    require(notices.stat().st_size == 497_558 and
            hashlib.sha256(notices.read_bytes()).hexdigest() ==
            "d707fa72622d4f60ef6f76eba7dac458a9e777397ab50e7fc26cdd53817adcc6",
            "CLI notices differ from the signed 0.1.61 release")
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
        if path != notices and not re.search(r"\.(png|jpe?g|gif|webp|svg|woff2?|ttf|otf)$", rel, re.IGNORECASE):
            size = path.stat().st_size
            require(size <= 256 * 1024, f"{rel} is {size} bytes; exceeds 256 KiB directory limit")

    print(f"Ferrite plugin {version}: manifests, stdio variant, lock, setup release, rules, hosted MCP configuration, icons, skill, starter, directory limits and archive pins verified")


if __name__ == "__main__":
    main()
