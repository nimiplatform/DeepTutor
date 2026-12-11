"""Local conftest for RAG integration tests.

The ``--pipeline`` option must be registered from a conftest (or a real
plugin), not from a test module — otherwise pytest raises
``ValueError: pytest_addoption is only supported from a plugin or conftest``.
"""

from __future__ import annotations

import pytest


def pytest_addoption(parser):
    """Register the ``--pipeline`` CLI option used by the integration tests."""
    parser.addoption(
        "--pipeline",
        action="store",
        default="llamaindex",
        help="Pipeline to test (e.g. llamaindex, all)",
    )

@pytest.fixture
def synthetic_index_config():
    """Bind storage fixtures to their synthetic vectors instead of a live App index."""
    from deeptutor.services.embedding.config import EmbeddingConfig, embedding_config_scope

    with embedding_config_scope(EmbeddingConfig(binding="test", model="fixture", api_key="")):
        yield
