"""DeepTutor's supervised worker is a separate entry point from its CLI and SDK."""

_worker = False


def enable_worker_mode() -> None:
    """Select host-owned AI for this process, including after the connection closes."""
    global _worker
    _worker = True


def is_nimi_worker() -> bool:
    return _worker
