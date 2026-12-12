"""Video-generation service — text-to-video via the active model catalog.

Public facade used by the chat tool, the API router and the config test runner.
Config is resolved from ``services.videogen`` exactly like llm/embedding/tts, so
video providers are configured through the same Settings catalog UI.

Generation is an async task (submit → poll → download); pass ``progress`` to
forward render status to the caller (e.g. the chat stream).
"""

from __future__ import annotations

from typing import Any

from deeptutor.nimi import is_nimi_worker
from deeptutor.services.generation_http import GenerationProviderError
from deeptutor.services.videogen.adapters import get_videogen_adapter
from deeptutor.services.videogen.base import ProgressFn
from deeptutor.services.videogen.config import VideogenConfig


async def generate_video(
    prompt: str,
    *,
    catalog: dict[str, Any] | None = None,
    aspect_ratio: str | None = None,
    duration: str | None = None,
    resolution: str | None = None,
    progress: ProgressFn | None = None,
    action=None,
) -> tuple[bytes, str]:
    """Generate one video for ``prompt`` using the active videogen selection.

    Returns ``(video_bytes, content_type)``. ``aspect_ratio`` / ``duration`` /
    ``resolution`` override the catalog defaults for this call.
    """
    if is_nimi_worker():
        from deeptutor.nimi.media import MediaError, job_media
        from deeptutor.services.llm.exceptions import LLMProviderError
        if catalog is not None:
            raise ValueError("Use the Nimi button on the side to choose a video model.")
        parameters = {"prompt": prompt, "ratio": aspect_ratio or "", "resolution": resolution or ""}
        if duration is not None and str(duration).strip():
            parameters["durationSec"] = float(duration)
        try:
            media = await job_media("video-generate", parameters, "video/", action=action, progress=progress)
            if len(media) != 1:
                raise MediaError("Nimi returned an unexpected number of videos.")
            return media[0]
        except (MediaError, LLMProviderError) as exc:
            raise GenerationProviderError(str(exc)) from exc

    from deeptutor.services.config.provider_runtime import resolve_videogen_runtime_config

    prompt = (prompt or "").strip()
    if not prompt:
        raise GenerationProviderError("Cannot generate a video from an empty prompt.")
    config = resolve_videogen_runtime_config(catalog=catalog)
    if aspect_ratio:
        config.aspect_ratio = aspect_ratio
    if duration:
        config.duration = duration
    if resolution:
        config.resolution = resolution
    adapter = get_videogen_adapter(config.adapter)
    return await adapter.generate(prompt, config, progress=progress)


async def probe_video(prompt: str, *, catalog: dict[str, Any] | None = None) -> str:
    """Submit a video task and return its id without waiting for the render.

    Used by the Settings "Test connection" probe to validate endpoint + auth +
    model cheaply (a full render is slow and billable).
    """
    if is_nimi_worker():
        raise ValueError("Use the Nimi button on the side to check the video model.")

    from deeptutor.services.config.provider_runtime import resolve_videogen_runtime_config

    prompt = (prompt or "").strip() or "A short test clip."
    config = resolve_videogen_runtime_config(catalog=catalog)
    adapter = get_videogen_adapter(config.adapter)
    return await adapter.submit_task(prompt, config)


__all__ = ["GenerationProviderError", "VideogenConfig", "generate_video", "probe_video"]
