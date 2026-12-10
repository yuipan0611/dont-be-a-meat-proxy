"""Run the credential-free CI jobs from a clean checkout in offline containers."""

from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import PurePosixPath
import re
import subprocess


def local_path(repo, path):
    parts = PurePosixPath(path)
    if parts.is_absolute() or ".." in parts.parts or not (repo / path).resolve().is_relative_to(repo):
        raise ValueError("Unsafe path in offline CI workflow")
    return "/repo/" + path


def suites(repo):
    import yaml

    jobs = yaml.load((repo / ".github/workflows/ci.yml").read_text(), Loader=yaml.BaseLoader)["jobs"]
    if "node" not in jobs or set(jobs) - {"node", "python", "validator"}:
        raise ValueError("Offline runner does not support this CI job layout")
    node_image = os.getenv("HUB_PUBLISH_NODE_IMAGE", "hub-publish-ci:node22")
    node_volume = os.getenv("HUB_PUBLISH_NPM_CACHE", "hub-publish-npm-cache")
    node = jobs["node"]
    cases = node["strategy"]["matrix"]["include"]
    install = next((step["run"] for step in node["steps"]
                    if step.get("name") == "Install locked dependencies"), None)
    for case in cases:
        package = case.get("package")
        env = {"npm_config_offline": "true"}
        commands = [case["command"]]
        if package:
            if not install:
                raise ValueError("Offline CI requires the locked dependency install step")
            env["PACKAGE_DIR"] = local_path(repo, package)
            commands.insert(0, install)
        yield case["suite"], node_image, "bash", commands, env, f"{node_volume}:/root/.npm"

    if "python" in jobs:
        for step in jobs["python"]["steps"]:
            if "run" in step and step.get("name") != "Install backup and configuration tools":
                yield step["name"], node_image, "bash", [step["run"]], step.get("env", {}), None

    if "validator" in jobs:
        for step in jobs["validator"]["steps"]:
            if "run" in step:
                go_version = re.search(r"(?m)^go (\d+\.\d+\.\d+)$", (repo / "server/validator/go.mod").read_text())
                if not go_version:
                    raise ValueError("Missing pinned Go version")
                go_image = os.getenv("HUB_PUBLISH_GO_IMAGE", f"golang:{go_version[1]}-alpine")
                go_volume = os.getenv("HUB_PUBLISH_GO_CACHE", "hub-publish-go-cache")
                yield step["name"], go_image, "sh", [step["run"]], {
                    "GOPROXY": "off", "GOSUMDB": "off", "GOTOOLCHAIN": "local",
                    "HUB_CI_DIRECTORY": local_path(repo, step.get("working-directory", ".")),
                }, f"{go_volume}:/go"


def run(repo, logs):
    jobs = list(suites(repo))
    if not jobs:
        raise ValueError("No offline CI tests discovered")
    logs.mkdir(mode=0o700)
    docker = ["docker", "run", "--rm", "--network", "none", "--pull", "never",
              "--mount", f"type=bind,source={repo},target=/clean,readonly"]
    setup = 'mkdir /repo\ncp -R /clean/. /repo/\ncd "${HUB_CI_DIRECTORY:-/repo}"'
    def run_suite(job):
        name, image, shell, commands, env, cache = job
        if not re.fullmatch(r"[a-zA-Z0-9 -]+", name):
            raise ValueError("Unsafe name in offline CI workflow")
        args = docker.copy()
        if cache:
            args += ["--volume", cache]
        for key, value in env.items():
            args += ["--env", f"{key}={value}"]
        logfile = logs / (name.replace(" ", "-") + ".log")
        flags = "-euo" if shell == "bash" else "-eu"
        shell_args = [shell, flags, "pipefail", "-c"] if shell == "bash" else [shell, flags, "-c"]
        with logfile.open("wb") as output:
            status = subprocess.run([*args, image, *shell_args, "\n".join([setup, *commands])],
                                    stdout=output, stderr=subprocess.STDOUT).returncode
        contents = logfile.read_text(errors="replace")
        summary = re.findall(r"(?m)^# (?:tests|pass|fail|skipped) \d+$|^Ran \d+ tests? in [\d.]+s$|^OK(?: \(skipped=\d+\))?$", contents)
        return name, status, ", ".join(summary), logfile.name

    failed = False
    with ThreadPoolExecutor(max_workers=4) as pool:
        for name, status, summary, logfile in pool.map(run_suite, jobs):
            print(f"Offline CI {name}: exit={status} {summary} ({logfile})", flush=True)
            failed |= status != 0
    return not failed
