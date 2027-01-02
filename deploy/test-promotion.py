#!/usr/bin/env python3
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
IMAGE = "ghcr.io/mirivlad/polden"

FAKE_DOCKER = r'''#!/usr/bin/env python3
import json
import os
import sys
from pathlib import Path

state_path = Path(os.environ["FAKE_DOCKER_STATE"])
state = json.loads(state_path.read_text())
args = sys.argv[1:]
state.setdefault("calls", []).append(args)

def finish(code=0, out="", err=""):
    state_path.write_text(json.dumps(state))
    if out:
        print(out)
    if err:
        print(err, file=sys.stderr)
    sys.exit(code)

def maybe_fail(op, ref=None):
    for rule in list(state.get("failures", [])):
        if rule.get("op") == op and (rule.get("ref") is None or rule.get("ref") == ref):
            rule["times"] = rule.get("times", 1) - 1
            if rule["times"] <= 0:
                state["failures"].remove(rule)
            finish(rule.get("code", 1), err=rule.get("message", "simulated docker failure"))

op = args[0] if args else ""
if op == "login":
    sys.stdin.read()
    finish(0, "Login Succeeded")
elif op == "pull":
    ref = args[1]
    maybe_fail("pull", ref)
    if ref in state.get("remote", {}):
        state.setdefault("local", {})[ref] = state["remote"][ref]
        finish(0, f"Status: Downloaded newer image for {ref}")
    finish(1, err=f"Error response from daemon: manifest for {ref} not found: manifest unknown")
elif op == "push":
    ref = args[1]
    maybe_fail("push", ref)
    if ref not in state.get("local", {}):
        finish(1, err=f"An image does not exist locally with the tag: {ref}")
    state.setdefault("remote", {})[ref] = state["local"][ref]
    finish(0, f"Pushed {ref}")
elif op == "tag":
    src, dst = args[1], args[2]
    if src not in state.get("local", {}):
        finish(1, err=f"No such image: {src}")
    state.setdefault("local", {})[dst] = dict(state["local"][src])
    finish(0, f"Tagged {dst}")
elif op == "image" and len(args) >= 3 and args[1] == "inspect":
    fmt, ref = args[3], args[4]
    if ref not in state.get("local", {}):
        finish(1, err=f"No such image: {ref}")
    image = state["local"][ref]
    if "revision" in fmt:
        finish(0, image.get("revision", ""))
    if fmt == "{{.Id}}":
        finish(0, image.get("id", ""))
    if "RepoDigests" in fmt:
        finish(0, f"{ref}@{image.get('digest', 'sha256:deadbeef')}")
    finish(1, err=f"unsupported inspect format: {fmt}")
elif op == "image" and len(args) >= 3 and args[1] == "rm":
    for ref in args[2:]:
        state.setdefault("local", {}).pop(ref, None)
    finish(0)
elif op == "load":
    sys.stdin.buffer.read()
    state.setdefault("local", {})["polden:test"] = dict(state["tested_image"])
    finish(0, "Loaded image: polden:test")
elif op == "save":
    sys.stdout.buffer.write(b"fake-image-archive")
    sys.stdout.buffer.flush()
    finish(0)
elif op == "run":
    ref = args[-1]
    maybe_fail("run", ref)
    finish(0, "fake-container-id")
elif op == "rm":
    finish(0)
else:
    finish(1, err=f"unsupported fake docker call: {args}")
'''

FAKE_CURL = r'''#!/usr/bin/env python3
import sys
url = sys.argv[-1]
if url.endswith("/healthz"):
    print("ok")
elif url.endswith("/manifest.webmanifest"):
    print('{"short_name":"Полдень-САПР"}')
else:
    print('Полдень-СИМ Полдень-ПП Инженерная мастерская')
'''


def git(*args, cwd=None, check=True):
    proc = subprocess.run(["git", *map(str, args)], cwd=cwd, text=True, capture_output=True)
    if check and proc.returncode != 0:
        raise RuntimeError(f"git {' '.join(map(str, args))} failed: {proc.stderr}")
    return proc


def setup_repo(tmp, versions):
    work = tmp / "work"
    work.mkdir()
    git("init", "-b", "main", cwd=work)
    git("config", "user.email", "test@example.invalid", cwd=work)
    git("config", "user.name", "Test", cwd=work)
    remote = tmp / "remote.git"
    git("init", "--bare", "--initial-branch=main", str(remote))
    git("remote", "add", "origin", str(remote), cwd=work)
    shutil.copy(ROOT / "compose.yaml", work)
    git("add", "compose.yaml", cwd=work)
    commits = {}
    for version in versions:
        (work / "version.txt").write_text(version + "\n")
        git("add", "version.txt", cwd=work)
        git("commit", "-m", version, cwd=work)
        git("tag", "-a", version, "-m", version, cwd=work)
        commits[version] = git("rev-parse", "HEAD", cwd=work).stdout.strip()
    for tag in ("sim-v1.3.0", "pcb-v1.0.0", "home-v1.0.0"):
        git("tag", tag, commits[versions[0]], cwd=work)
    git("push", "origin", "main", "--tags", cwd=work)
    return work, remote, commits


def set_git_latest(work, version):
    git("tag", "-f", "-a", "latest", "-m", "latest", version, cwd=work)
    git("push", "--force", "origin", "refs/tags/latest", cwd=work)


def remote_latest(remote):
    proc = git("--git-dir", str(remote), "rev-parse", "--verify", "refs/tags/latest^{commit}", check=False)
    return proc.stdout.strip() if proc.returncode == 0 else None


def image_id_for(commit, suffix=""):
    return "sha256:" + (commit + suffix).ljust(64, "0")[:64]


def add_image(state, ref, commit, suffix=""):
    state.setdefault("remote", {})[ref] = {"id": image_id_for(commit, suffix), "revision": commit}


def write_state(path, state):
    path.write_text(json.dumps(state))


def read_state(path):
    return json.loads(path.read_text())


def make_bin(tmp):
    bin_dir = tmp / "bin"
    bin_dir.mkdir()
    for name, content in (("docker", FAKE_DOCKER), ("curl", FAKE_CURL)):
        path = bin_dir / name
        path.write_text(content)
        path.chmod(0o755)
    return bin_dir


def run_script(script, work, bin_dir, state_path, env_extra=None):
    shutil.copytree(ROOT / "deploy", work / "deploy", dirs_exist_ok=True)
    (work / "deploy/publish-bundle.sh").write_text('test ! -f fail-release\n')
    (work / "deploy/test-compose.sh").write_text(
        'set -eu\ngrep -F "$PCB_TEST_IMAGE}" compose.yaml\ngrep -F "$PLATFORM_TEST_IMAGE}" compose.yaml\n'
        'set -eu\ngrep -F "$POLDEN_TEST_IMAGE}" compose.yaml\n'
        'grep -F "$SIM_TEST_IMAGE}" compose.yaml\ntest ! -f fail-integration\n'
    )
    env = os.environ.copy()
    env.update({
        "PATH": f"{bin_dir}:{env['PATH']}",
        "FAKE_DOCKER_STATE": str(state_path),
        "IMAGE": IMAGE,
        "GH_TOKEN": "test-token",
        "GITHUB_ACTOR": "tester",
    })
    if env_extra:
        env.update(env_extra)
    return subprocess.run(["bash", str(work / "deploy" / script)], cwd=work, env=env,
                          text=True, capture_output=True)


def promote(work, bin_dir, state_path, tag, commit):
    state = read_state(state_path)
    if f"{IMAGE}-sim:v1.3.0" not in state["remote"]:
        add_image(state, f"{IMAGE}-sim:v1.3.0", git("rev-parse", "sim-v1.3.0", cwd=work).stdout.strip())
        for name, prefix in (("pcb", "pcb"), ("platform", "home")):
            add_image(state, f"{IMAGE}-{name}:v1.0.0", git("rev-parse", f"{prefix}-v1.0.0", cwd=work).stdout.strip())
        write_state(state_path, state)
    return run_script("promote-latest.sh", work, bin_dir, state_path, {
        "GITHUB_REF_NAME": tag,
        "GITHUB_SHA": commit,
    })


def assert_bundle(remote, cad, sim="v1.3.0", pcb="v1.0.0", home="v1.0.0"):
    sha = remote_latest(remote)
    refs = (f"refs/tags/platform-{cad}-sim-{sim}-pcb-{pcb}-home-{home}", "refs/heads/platform-stable")
    for ref in refs:
        assert git("rev-parse", ref + "^{commit}", cwd=remote).stdout.strip() == sha
    compose = git("show", sha + ":compose.yaml", cwd=remote).stdout
    assert f"{IMAGE}-pcb:{pcb}" in compose and f"{IMAGE}-platform:{home}" in compose
    assert f"{IMAGE}:{cad}" in compose and f"{IMAGE}-sim:{sim}" in compose


def calls_with(state, op, ref=None):
    result = []
    for call in state.get("calls", []):
        if call and call[0] == op and (ref is None or (len(call) > 1 and call[1] == ref)):
            result.append(call)
    return result


def test_partial_failure_retry_and_old_event_reconcile(tmp):
    versions = ["v0.8.1", "v0.8.2"]
    work, remote, commits = setup_repo(tmp, versions)
    set_git_latest(work, "v0.8.1")
    state_path = tmp / "state.json"
    state = {
        "remote": {},
        "local": {},
        "failures": [{
            "op": "push",
            "ref": f"{IMAGE}:latest",
            "message": "dial tcp 1.2.3.4:443: i/o timeout",
            "times": 1,
        }],
        "calls": [],
    }
    add_image(state, f"{IMAGE}:v0.8.1", commits["v0.8.1"])
    add_image(state, f"{IMAGE}:v0.8.2", commits["v0.8.2"])
    add_image(state, f"{IMAGE}:latest", commits["v0.8.1"])
    write_state(state_path, state)
    bin_dir = make_bin(tmp)

    proc = promote(work, bin_dir, state_path, "v0.8.2", commits["v0.8.2"])
    assert proc.returncode != 0, proc.stdout + proc.stderr
    assert remote_latest(remote) == commits["v0.8.1"]
    state = read_state(state_path)
    assert state["remote"][f"{IMAGE}:latest"]["revision"] == commits["v0.8.1"]

    # Повторный запуск старого релиза восстанавливает обе ссылки на максимум, а не откатывает.
    proc = promote(work, bin_dir, state_path, "v0.8.1", commits["v0.8.1"])
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert_bundle(remote, "v0.8.2")
    state = read_state(state_path)
    assert state["remote"][f"{IMAGE}:latest"]["revision"] == commits["v0.8.2"]
    assert state["remote"][f"{IMAGE}:latest"]["id"] == image_id_for(commits["v0.8.2"])

    pushes_before = len(calls_with(state, "push", f"{IMAGE}:latest"))
    proc = promote(work, bin_dir, state_path, "v0.8.2", commits["v0.8.2"])
    assert proc.returncode == 0, proc.stdout + proc.stderr
    state = read_state(state_path)
    assert len(calls_with(state, "push", f"{IMAGE}:latest")) == pushes_before


def test_concurrent_versions_promote_highest(tmp):
    versions = ["v0.8.1", "v0.8.2", "v0.8.3"]
    work, remote, commits = setup_repo(tmp, versions)
    set_git_latest(work, "v0.8.1")
    state_path = tmp / "state.json"
    state = {"remote": {}, "local": {}, "failures": [], "calls": []}
    for version in versions:
        add_image(state, f"{IMAGE}:{version}", commits[version])
    add_image(state, f"{IMAGE}:latest", commits["v0.8.1"])
    write_state(state_path, state)
    bin_dir = make_bin(tmp)

    # Задача старого/промежуточного релиза видит уже опубликованный более новый образ.
    proc = promote(work, bin_dir, state_path, "v0.8.2", commits["v0.8.2"])
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert_bundle(remote, "v0.8.3")
    state = read_state(state_path)
    assert state["remote"][f"{IMAGE}:latest"]["revision"] == commits["v0.8.3"]
    assert state["remote"][f"{IMAGE}:latest"]["id"] == image_id_for(commits["v0.8.3"])

    pushes_before = len(calls_with(state, "push", f"{IMAGE}:latest"))
    proc = promote(work, bin_dir, state_path, "v0.8.1", commits["v0.8.1"])
    assert proc.returncode == 0, proc.stdout + proc.stderr
    state = read_state(state_path)
    assert_bundle(remote, "v0.8.3")
    assert state["remote"][f"{IMAGE}:latest"]["revision"] == commits["v0.8.3"]
    assert len(calls_with(state, "push", f"{IMAGE}:latest")) == pushes_before


def test_missing_newer_version_image_is_skipped(tmp):
    versions = ["v0.8.1", "v0.8.2", "v0.8.3"]
    work, remote, commits = setup_repo(tmp, versions)
    set_git_latest(work, "v0.8.1")
    state_path = tmp / "state.json"
    state = {"remote": {}, "local": {}, "failures": [], "calls": []}
    add_image(state, f"{IMAGE}:v0.8.1", commits["v0.8.1"])
    add_image(state, f"{IMAGE}:v0.8.2", commits["v0.8.2"])
    add_image(state, f"{IMAGE}:latest", commits["v0.8.1"])
    write_state(state_path, state)
    bin_dir = make_bin(tmp)

    proc = promote(work, bin_dir, state_path, "v0.8.2", commits["v0.8.2"])
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert_bundle(remote, "v0.8.2")
    state = read_state(state_path)
    assert state["remote"][f"{IMAGE}:latest"]["revision"] == commits["v0.8.2"]


def test_rollback_refused_when_newer_image_is_missing(tmp):
    versions = ["v0.8.1", "v0.8.2"]
    work, remote, commits = setup_repo(tmp, versions)
    set_git_latest(work, "v0.8.2")
    state_path = tmp / "state.json"
    state = {"remote": {}, "local": {}, "failures": [], "calls": []}
    add_image(state, f"{IMAGE}:v0.8.1", commits["v0.8.1"])
    add_image(state, f"{IMAGE}:latest", commits["v0.8.2"])
    write_state(state_path, state)
    bin_dir = make_bin(tmp)

    proc = promote(work, bin_dir, state_path, "v0.8.1", commits["v0.8.1"])
    assert proc.returncode != 0
    assert remote_latest(remote) == commits["v0.8.2"]
    state = read_state(state_path)
    assert state["remote"][f"{IMAGE}:latest"]["revision"] == commits["v0.8.2"]
    assert not calls_with(state, "push", f"{IMAGE}:latest")


def test_pull_network_and_auth_errors_abort(tmp):
    for index, message in enumerate([
        'Error response from daemon: Head "https://ghcr.io/v2/": unauthorized',
        'Error response from daemon: Get "https://ghcr.io/v2/": dial tcp: i/o timeout',
    ]):
        case = tmp / f"case-{index}"
        case.mkdir()
        versions = ["v0.8.1", "v0.8.2"]
        work, remote, commits = setup_repo(case, versions)
        set_git_latest(work, "v0.8.1")
        state_path = case / "state.json"
        state = {
            "remote": {},
            "local": {},
            "failures": [{
                "op": "pull",
                "ref": f"{IMAGE}:v0.8.2",
                "message": message,
                "times": 1,
            }],
            "calls": [],
        }
        add_image(state, f"{IMAGE}:v0.8.1", commits["v0.8.1"])
        add_image(state, f"{IMAGE}:v0.8.2", commits["v0.8.2"])
        add_image(state, f"{IMAGE}:latest", commits["v0.8.1"])
        write_state(state_path, state)
        bin_dir = make_bin(case)

        proc = promote(work, bin_dir, state_path, "v0.8.2", commits["v0.8.2"])
        assert proc.returncode != 0, proc.stdout + proc.stderr
        assert remote_latest(remote) == commits["v0.8.1"]
        state = read_state(state_path)
        assert state["remote"][f"{IMAGE}:latest"]["revision"] == commits["v0.8.1"]
        assert not calls_with(state, "push", f"{IMAGE}:latest")


def test_publish_keeps_existing_tag_and_refuses_on_pull_error(tmp):
    for index, mode in enumerate(["existing", "network-error", "missing"]):
        case = tmp / f"publish-{index}"
        case.mkdir()
        work, _remote, commits = setup_repo(case, ["v0.8.1"])
        (work / "polden-test-linux-amd64.tar.gz").write_bytes(b"tested-image")
        commit = commits["v0.8.1"]
        state_path = case / "state.json"
        state = {
            "remote": {},
            "local": {},
            "failures": [],
            "calls": [],
            "tested_image": {"id": image_id_for(commit, "tested"), "revision": commit},
        }
        ref = f"{IMAGE}:v0.8.1"
        if mode != "missing":
            add_image(state, ref, commit, "old")
        if mode == "network-error":
            state["failures"].append({
                "op": "pull",
                "ref": ref,
                "message": "unauthorized: authentication required",
                "times": 1,
            })
        write_state(state_path, state)
        bin_dir = make_bin(case)

        proc = run_script("publish-release-image.sh", work, bin_dir, state_path, {
            "GITHUB_REF_NAME": "v0.8.1",
            "GITHUB_SHA": commit,
        })
        state = read_state(state_path)
        if mode == "existing":
            assert proc.returncode == 0, proc.stdout + proc.stderr
            assert state["remote"][ref]["id"] == image_id_for(commit, "old")
            assert not calls_with(state, "push", ref)
        elif mode == "network-error":
            assert proc.returncode != 0
            assert state["remote"][ref]["id"] == image_id_for(commit, "old")
            assert not calls_with(state, "push", ref)
        else:
            assert proc.returncode == 0, proc.stdout + proc.stderr
            assert state["remote"][ref]["id"] == image_id_for(commit, "tested")
            assert calls_with(state, "push", ref)


def test_sim_release_failure_and_retry(tmp):
    work, remote, commits = setup_repo(tmp, ["v0.8.2", "sim-v1.4.0"])
    state_path = tmp / "state.json"
    state = {"remote": {}}
    add_image(state, f"{IMAGE}:v0.8.2", commits["v0.8.2"])
    write_state(state_path, state)
    bin_dir = make_bin(tmp)
    proc = promote(work, bin_dir, state_path, "v0.8.2", commits["v0.8.2"])
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert_bundle(remote, "v0.8.2")
    first = remote_latest(remote)
    state = read_state(state_path)
    add_image(state, f"{IMAGE}-sim:v1.4.0", commits["sim-v1.4.0"])
    write_state(state_path, state)
    (work / "fail-integration").touch()
    proc = promote(work, bin_dir, state_path, "sim-v1.4.0", commits["sim-v1.4.0"])
    assert proc.returncode != 0
    assert_bundle(remote, "v0.8.2")
    assert not git("tag", "-l", "platform-*-sim-v1.4.0-*", cwd=remote).stdout
    assert read_state(state_path)["remote"][f"{IMAGE}-sim:latest"]["revision"] == state["remote"][f"{IMAGE}-sim:v1.3.0"]["revision"]
    (work / "fail-integration").unlink()
    git("restore", "--staged", "--worktree", "compose.yaml", cwd=work)
    proc = promote(work, bin_dir, state_path, "sim-v1.4.0", commits["sim-v1.4.0"])
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert_bundle(remote, "v0.8.2", "v1.4.0")
    git("merge-base", "--is-ancestor", first, remote_latest(remote), cwd=remote)
    assert git("rev-parse", "platform-v0.8.2-sim-v1.3.0-pcb-v1.0.0-home-v1.0.0^{commit}", cwd=remote).stdout.strip() == first

    # Losing both registry pointers must not roll back an already published bundle.
    state = read_state(state_path)
    for tag in ("v1.4.0", "latest"):
        del state["remote"][f"{IMAGE}-sim:{tag}"]
    write_state(state_path, state)
    proc = promote(work, bin_dir, state_path, "v0.8.2", commits["v0.8.2"])
    assert proc.returncode != 0 and "отказ откатить" in proc.stderr, proc.stdout + proc.stderr
    assert_bundle(remote, "v0.8.2", "v1.4.0")


def test_pcb_asset_gate_and_independent_update(tmp):
    work, remote, commits = setup_repo(tmp, ["v0.9.0", "pcb-v1.1.0"])
    state_path = tmp / "state.json"
    state = {"remote": {}}
    add_image(state, f"{IMAGE}:v0.9.0", commits["v0.9.0"])
    write_state(state_path, state)
    bin_dir = make_bin(tmp)
    proc = promote(work, bin_dir, state_path, "v0.9.0", commits["v0.9.0"])
    assert proc.returncode == 0, proc.stderr
    state = read_state(state_path)
    add_image(state, f"{IMAGE}-pcb:v1.1.0", commits["pcb-v1.1.0"])
    write_state(state_path, state)
    (work / "fail-release").touch()
    proc = promote(work, bin_dir, state_path, "pcb-v1.1.0", commits["pcb-v1.1.0"])
    assert proc.returncode != 0
    assert_bundle(remote, "v0.9.0")
    assert read_state(state_path)["remote"][f"{IMAGE}-pcb:latest"]["revision"] == commits["v0.9.0"]
    (work / "fail-release").unlink()
    proc = promote(work, bin_dir, state_path, "pcb-v1.1.0", commits["pcb-v1.1.0"])
    assert proc.returncode == 0, proc.stderr
    assert_bundle(remote, "v0.9.0", pcb="v1.1.0")


def test_four_tags_wait_for_all_images(tmp):
    work, remote, commits = setup_repo(tmp, ["v0.9.0", "v0.10.0"])
    rev = commits["v0.10.0"]
    for tag in ("sim-v1.4.0", "pcb-v1.1.0", "home-v1.1.0"):
        git("tag", "-a", tag, "-m", tag, rev, cwd=work)
    git("push", "origin", "--tags", cwd=work)
    set_git_latest(work, "v0.9.0")
    state_path = tmp / "state.json"
    state = {"remote": {}}
    add_image(state, f"{IMAGE}:v0.9.0", commits["v0.9.0"])
    add_image(state, f"{IMAGE}-sim:v1.4.0", rev)
    add_image(state, f"{IMAGE}-pcb:v1.1.0", rev)
    add_image(state, f"{IMAGE}-platform:v1.1.0", rev)
    write_state(state_path, state)
    bin_dir = make_bin(tmp)
    proc = promote(work, bin_dir, state_path, "home-v1.1.0", rev)
    assert proc.returncode == 0, proc.stderr
    assert remote_latest(remote) == commits["v0.9.0"]
    assert not git("tag", "-l", "platform-*", cwd=remote).stdout
    state = read_state(state_path)
    assert not calls_with(state, "push")
    add_image(state, f"{IMAGE}:v0.10.0", rev)
    write_state(state_path, state)
    proc = promote(work, bin_dir, state_path, "v0.10.0", rev)
    assert proc.returncode == 0, proc.stderr
    assert_bundle(remote, "v0.10.0", "v1.4.0", "v1.1.0", "v1.1.0")


def main():
    tests = [
        test_four_tags_wait_for_all_images,
        test_pcb_asset_gate_and_independent_update,
        test_sim_release_failure_and_retry,
        test_partial_failure_retry_and_old_event_reconcile,
        test_concurrent_versions_promote_highest,
        test_missing_newer_version_image_is_skipped,
        test_rollback_refused_when_newer_image_is_missing,
        test_pull_network_and_auth_errors_abort,
        test_publish_keeps_existing_tag_and_refuses_on_pull_error,
    ]
    for test in tests:
        with tempfile.TemporaryDirectory(prefix="polden-promotion-test-") as directory:
            test(Path(directory))
        print(f"PASS {test.__name__}")
    print(f"Все {len(tests)} проверок логики публикации пройдены.")


if __name__ == "__main__":
    main()
