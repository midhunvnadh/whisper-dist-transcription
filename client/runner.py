"""Coordinate backend health, capacity-aware work, retries, and progress."""
from collections import deque
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
import queue
import time
from pathlib import Path

import requests

from .backends import BackendUnavailable, probe_server
from .config import base_urls, files, source_dir, transcript_dir
from .dashboard import render
from .transcription import transcribe_recording


HEALTH_CHECK_INTERVAL = 5


def run_batch():
    urls = list(dict.fromkeys(url.strip().rstrip("/") for url in base_urls if url.strip()))
    if not urls:
        print("No transcription backends are configured.")
        return

    transcript_dir.mkdir(parents=True, exist_ok=True)
    recordings = files()
    if not recordings:
        print("No M4A recordings found.")
        return

    pending = deque()
    skipped = 0
    for path in recordings:
        relative = Path(path).relative_to(Path(source_dir))
        output = transcript_dir / relative.with_suffix(".txt")
        if output.is_file():
            skipped += 1
            continue
        pending.append((path, output, relative.as_posix()))

    if not pending:
        print(f"Finished: 0 transcribed, {skipped} skipped, 0 failed.")
        return

    updates = queue.Queue()
    active = {}
    completed = failed = 0
    futures = {}
    server_state = {
        url: {"capacity": 0, "active": 0, "available": False, "checked": False, "system": None}
        for url in urls
    }
    next_health_check = 0.0
    next_server_index = 0

    # The executor can use recovered capacity; server_state enforces each backend's
    # actual worker count reported by /health.
    with (
        ThreadPoolExecutor(max_workers=len(urls)) as health_pool,
        ThreadPoolExecutor(max_workers=max(1, len(pending))) as pool,
    ):
        while pending or futures:
            if time.monotonic() >= next_health_check:
                health_checks = {
                    url: health_pool.submit(probe_server, url)
                    for url in urls
                }
                for url, state in server_state.items():
                    try:
                        health = health_checks[url].result()
                        workers = health["workers"]
                        recovered = not state["available"]
                        changed = state["capacity"] != workers
                        state["capacity"] = workers
                        state["available"] = True
                        state["system"] = health["system"]
                        if recovered:
                            print(f"Backend available: {url} ({workers} worker{'s' if workers != 1 else ''})")
                        elif changed:
                            print(f"Backend capacity updated: {url} ({workers} worker{'s' if workers != 1 else ''})")
                    except (requests.RequestException, TypeError, ValueError, RuntimeError) as exc:
                        if state["available"] or not state["checked"]:
                            print(f"Backend unavailable: {url} ({exc}); will retry health checks")
                        state["available"] = False
                        state["capacity"] = 0
                    state["checked"] = True
                next_health_check = time.monotonic() + HEALTH_CHECK_INTERVAL

            # Dispatch only into currently free worker slots.
            while pending:
                eligible = [
                    url for url, state in server_state.items()
                    if state["available"] and state["active"] < state["capacity"]
                ]
                if not eligible:
                    break
                url = eligible[next_server_index % len(eligible)]
                next_server_index += 1
                path, output, name = pending.popleft()
                active[name] = ("Starting", 0, url)
                server_state[url]["active"] += 1
                futures[pool.submit(transcribe_recording, path, output, url, updates)] = (path, output, name, url)

            while True:
                try:
                    path, status, percent = updates.get_nowait()
                except queue.Empty:
                    break
                for candidate, _, name, url in futures.values():
                    if candidate == path:
                        active[name] = (status, percent, url)
                        break

            if futures:
                done, _ = wait(futures, timeout=0.5, return_when=FIRST_COMPLETED)
            else:
                time.sleep(0.5)
                done = set()

            for future in done:
                path, output, name, url = futures.pop(future)
                server_state[url]["active"] -= 1
                try:
                    future.result()
                    completed += 1
                    active.pop(name, None)
                except BackendUnavailable as exc:
                    pending.appendleft((path, output, name))
                    active[name] = ("Waiting for backend", 0, url)
                    if server_state[url]["available"]:
                        print(f"Backend unavailable: {url} ({exc}); will retry this recording")
                    server_state[url]["available"] = False
                    server_state[url]["capacity"] = 0
                except (requests.RequestException, RuntimeError, OSError, ValueError) as exc:
                    failed += 1
                    active[name] = (f"Failed: {exc}", 0, url)
            render(active, completed, skipped, failed, len(recordings), server_state)

    print(f"\nFinished: {completed} transcribed, {skipped} skipped, {failed} failed.")
