"""Exercise the embedding client through DeepTutor's Nimi business transport."""

from __future__ import annotations

import asyncio
from dataclasses import replace
from unittest.mock import AsyncMock, call

import pytest

from deeptutor.services.embedding.client import EmbeddingClient, get_embedding_client
from deeptutor.services.embedding.config import embedding_config_scope, get_embedding_config


@pytest.fixture
def transport(monkeypatch):
    host = AsyncMock()
    monkeypatch.setattr("deeptutor.services.embedding.client.get_transport", lambda: host)
    return host


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("role", "purpose"),
    [(None, "retrieval-document"), ("search_document", "retrieval-document"), ("search_query", "retrieval-query")],
)
async def test_batches_preserve_order_role_and_progress(transport, role, purpose):
    texts = [str(i) for i in range(17)]
    vectors = [[i, 1] for i in range(len(texts))]
    transport.request.side_effect = [
        {"spaceId": "space-a", "vectors": vectors[:16]},
        {"spaceId": "space-a", "vectors": vectors[16:]},
    ]
    progress = []
    result = await EmbeddingClient().embed(
        texts, lambda current, total: progress.append((current, total)), input_type=role
    )
    assert result == vectors
    assert transport.request.await_args_list == [
        call("embedding.batch", {"inputs": texts[:16], "purpose": purpose}),
        call("embedding.batch", {"inputs": texts[16:], "purpose": purpose}),
    ]
    assert progress == [(1, 2), (2, 2)]


@pytest.mark.asyncio
@pytest.mark.parametrize("vectors", [[], [[1], [2]], [[None]], [[]], [[float("nan")]], [[True]]])
async def test_invalid_batch_never_completes_progress(transport, vectors):
    transport.request.return_value = {"spaceId": "space-a", "vectors": vectors}
    progress = []
    with pytest.raises(ValueError):
        await EmbeddingClient().embed(["reading"], lambda n, total: progress.append(n))
    assert progress == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("space_id", "vector", "error"),
    [("", [1, 2], "spaceId"), ("other", [1, 2], "space changed"), ("saved", [1], "dimension changed")],
)
async def test_existing_index_rejects_incompatible_results(transport, space_id, vector, error):
    client = EmbeddingClient(replace(get_embedding_config(), space_id="saved", dim=2))
    transport.request.return_value = {"spaceId": space_id, "vectors": [vector]}
    with pytest.raises(ValueError, match=error):
        await client.embed(["reading"])


@pytest.mark.asyncio
async def test_reject_dimension_drift_across_batches(transport):
    transport.request.side_effect = [
        {"spaceId": "same", "vectors": [[1, 2]] * 16},
        {"spaceId": "same", "vectors": [[1]]},
    ]
    with pytest.raises(ValueError, match="dimension changed"):
        await EmbeddingClient().embed(["reading"] * 17)


@pytest.mark.asyncio
async def test_cancellation_does_not_dispatch_the_next_batch(transport):
    transport.request.side_effect = asyncio.CancelledError()
    with pytest.raises(asyncio.CancelledError):
        await EmbeddingClient().embed(["reading"] * 17)
    transport.request.assert_awaited_once()


@pytest.mark.asyncio
async def test_unadmitted_inputs_do_not_reach_transport(transport):
    with pytest.raises(ValueError, match="Nimi button.*embedding model"):
        EmbeddingClient(replace(get_embedding_config(), binding="external"))
    client = EmbeddingClient()
    assert await client.embed([]) == []
    for inputs in [["  "], ["reading"] * 16 + ["文" * 10923]]:
        with pytest.raises(ValueError):
            await client.embed(inputs)
    with pytest.raises(ValueError, match="retrieval role"):
        await client.embed(["reading"], input_type="unknown")
    assert not client.supports_multimodal_contents()
    with pytest.raises(ValueError, match="Image embedding"):
        await client.embed_contents([{"type": "image"}])
    transport.request.assert_not_awaited()


@pytest.mark.asyncio
async def test_index_operations_capture_independent_spaces(transport):
    first = replace(get_embedding_config(), space_id="first", dim=2)
    second = replace(first, space_id="second", dim=1)
    with embedding_config_scope(first):
        a = get_embedding_client()
        with embedding_config_scope(second):
            b = get_embedding_client()
        assert get_embedding_client().config == first
    transport.request.side_effect = [
        {"spaceId": "second", "vectors": [[2]]},
        {"spaceId": "first", "vectors": [[1, 2]]},
    ]
    assert await b.embed(["new"]) == [[2]]
    assert await a.embed(["old"]) == [[1, 2]]
