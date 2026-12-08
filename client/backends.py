"""Backend health checks and failure types."""
import requests


class BackendUnavailable(RuntimeError):
    """The backend connection or service failed; retry the recording elsewhere."""


def probe_server(base_url: str) -> dict[str, object]:
    """Return a healthy backend's worker capacity and latest system metrics."""
    response = requests.get(f"{base_url}/health", timeout=5)
    if not response.ok:
        raise RuntimeError(f"HTTP {response.status_code}: {response.text[:500]}")

    health = response.json()
    if not isinstance(health, dict) or health.get("status") != "ok":
        raise RuntimeError("unexpected health response")

    workers = int(health.get("workers", 1))
    if workers < 1:
        raise RuntimeError("health response must report at least one worker")
    return {"workers": workers, "system": health.get("system")}
