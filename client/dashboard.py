"""Terminal progress display for a transcription batch."""
import sys


def gibibytes(byte_count: int | float | None) -> str:
    return f"{byte_count / (1024 ** 3):.1f} GB" if isinstance(byte_count, (int, float)) else "n/a"


def render(active: dict, completed: int, skipped: int, failed: int, total: int, servers: dict):
    lines = [f"Whisper batch transcription  |  Done {completed}/{total}  Skipped {skipped}  Failed {failed}"]
    lines.append("Backends:")
    for url, state in servers.items():
        if not state["available"]:
            lines.append(f"  {url}: unavailable")
            continue
        system = state.get("system") or {}
        cpu = system.get("cpu") or {}
        memory = system.get("memory") or {}
        disk = system.get("disk") or {}
        gpu = system.get("gpu") or {}
        cpu_text = f"CPU {cpu['percent']:.0f}%" if isinstance(cpu.get("percent"), (int, float)) else "CPU n/a"
        if isinstance(memory.get("percent"), (int, float)):
            memory_text = (
                f"RAM {memory['percent']:.0f}% "
                f"({gibibytes(memory.get('used_bytes'))}/{gibibytes(memory.get('total_bytes'))})"
            )
        else:
            memory_text = "RAM n/a"
        disk_text = (
            f"Disk {disk['percent']:.0f}%"
            if isinstance(disk.get("percent"), (int, float))
            else "Disk n/a"
        )
        gpu_memory = gpu.get("memory_active_bytes")
        gpu_text = f"MLX active {gibibytes(gpu_memory)}"
        utilization = gpu.get("utilization_percent")
        gpu_utilization = f"GPU {utilization:.0f}%" if isinstance(utilization, (int, float)) else "GPU util n/a"
        lines.append(
            f"  {url}: {cpu_text} | {memory_text} | {disk_text} | {gpu_text} | {gpu_utilization} | "
            f"workers {state['active']}/{state['capacity']}"
        )

    for name, (status, percent, server_url) in active.items():
        width = 24
        filled = round(width * percent / 100)
        bar = "█" * filled + "░" * (width - filled)
        lines.append(f"{name}\n  Server: {server_url}\n  {status:17} [{bar}] {percent:5.1f}%")
    if not active:
        lines.append("Waiting for recordings…")

    # Redraw one dashboard in place instead of printing a fresh screen per update.
    sys.stdout.write("\033[2J\033[H" + "\n".join(lines) + "\n")
    sys.stdout.flush()
