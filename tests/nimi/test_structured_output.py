"""Structured retries preserve the configured Nimi model settings.

Only a successful but unusable payload can reach the bounded second call.
Callers retain their own definition of a usable business result.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import pytest

from deeptutor.services.llm.config import (
    LLMConfig,
    reset_scoped_llm_config,
    set_scoped_llm_config,
)
from deeptutor.services.llm.structured_retry import (
    json_payload_is_usable,
    json_with_reasoning_retry,
    payload_with_reasoning_retry,
)


def _recorder(*responses: str):
    """A ``run`` that returns the given bodies in order, logging the effort."""
    efforts: list[str | None] = []
    remaining = list(responses)

    async def run(reasoning_effort: str | None) -> str:
        efforts.append(reasoning_effort)
        return remaining.pop(0) if remaining else ""

    return run, efforts


@pytest.mark.asyncio
async def test_unusable_output_is_retried_with_unchanged_model_settings() -> None:
    run, efforts = _recorder("", '{"spine": [1]}')
    result = await json_with_reasoning_retry(run, expected_key="spine")
    assert result == {"spine": [1]}
    assert efforts == [None, None]


@contextmanager
def configured_effort(effort: str | None) -> Iterator[None]:
    token = set_scoped_llm_config(
        LLMConfig(model="text.generate", api_key="", binding="nimi", reasoning_effort=effort)
    )
    try:
        yield
    finally:
        reset_scoped_llm_config(token)


@pytest.mark.asyncio
@pytest.mark.parametrize("configured", ["none", "NONE", "minimal", "minimum", "high", None])
async def test_structured_retry_preserves_the_selected_reasoning_effort(configured: str | None) -> None:
    run, efforts = _recorder("", '{"spine": [1]}')
    with configured_effort(configured):
        result = await json_with_reasoning_retry(run, expected_key="spine")
    assert result == {"spine": [1]}
    assert efforts == [None, None]


@pytest.mark.asyncio
async def test_the_expected_key_is_what_counts_as_answered() -> None:
    """A well-formed object missing the key is still a starved answer.

    This is the #1316 shape exactly: valid JSON, no content, and a caller that
    would have degraded silently.
    """
    run, efforts = _recorder('{"notes": "thinking..."}', '{"spine": [1]}')
    result = await json_with_reasoning_retry(run, expected_key="spine")
    assert result == {"spine": [1]}
    assert efforts == [None, None]
