"""Host and transcription-worker resource snapshots for /health."""
from pathlib import Path

import psutil


def collect_system_usage(worker_slots: list[dict]) -> dict:
    memory = psutil.virtual_memory()
    disk = psutil.disk_usage(Path.cwd())
    worker_gpu_memory = [
        slot["gpu_memory"]
        for slot in worker_slots
        if slot.get("gpu_memory") is not None
    ]

    def gpu_total(key: str) -> int:
        return sum(item.get(key, 0) for item in worker_gpu_memory)

    return {
        "cpu": {
            "percent": psutil.cpu_percent(interval=0.1),
            "logical_cores": psutil.cpu_count(),
        },
        "memory": {
            "total_bytes": memory.total,
            "used_bytes": memory.used,
            "available_bytes": memory.available,
            "percent": memory.percent,
        },
        "disk": {
            "path": str(Path.cwd()),
            "total_bytes": disk.total,
            "used_bytes": disk.used,
            "free_bytes": disk.free,
            "percent": disk.percent,
        },
        "gpu": {
            "backend": "MLX Metal",
            # MLX exposes allocator memory, not a GPU compute-utilization percentage.
            "utilization_percent": None,
            "memory_active_bytes": gpu_total("active_bytes"),
            "memory_cached_bytes": gpu_total("cached_bytes"),
            "memory_peak_bytes": gpu_total("peak_bytes"),
            "workers_reporting": len(worker_gpu_memory),
        },
        "workers": {
            "configured": len(worker_slots),
            "busy": sum(bool(slot.get("busy")) for slot in worker_slots),
        },
    }
