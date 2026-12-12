"""Every host-integration test uses the worker entry point."""

import pytest


@pytest.fixture(autouse=True)
def supervised_worker(nimi_worker):
    """Activate the same profile as the Electron worker, with no live session."""
