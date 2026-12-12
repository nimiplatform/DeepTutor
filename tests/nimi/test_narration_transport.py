"""The supervised video lesson uses the selected voice or retains captions."""

import asyncio

from deeptutor.agents.video_lesson import narration
from deeptutor.agents.video_lesson.narration import Clip, NarrationLine


def test_narrate_retains_timed_captions_when_nimi_speech_fails(monkeypatch) -> None:
    async def ready():
        return True

    attempts = []

    async def broken(text, *, voice):
        attempts.append((text, voice))
        raise RuntimeError("unavailable")

    monkeypatch.setattr(narration, "_nimi_tts_ready", ready)
    monkeypatch.setattr(narration, "_configured_voice", lambda lang: "selected")
    monkeypatch.setattr(narration, "speak_with_settings", broken)
    cache = {}
    clips = asyncio.run(narration.narrate([NarrationLine("s1", "一句话。")], "zh", cache=cache))
    assert attempts == [("一句话。", "selected")]
    assert clips["s1"].audio is None and clips["s1"].captions
    assert cache["一句话。"] is clips["s1"]


def test_narration_uses_the_nimi_voice_and_reuses_completed_clips(monkeypatch):
    async def ready():
        return True

    calls = []

    async def synthesize(text, *, voice):
        calls.append((text, voice))
        return Clip(text, 30, [(0, text)], b"clip")

    monkeypatch.setattr(narration, "_nimi_tts_ready", ready)
    monkeypatch.setattr(
        "deeptutor.services.settings.interface_settings.get_ui_settings",
        lambda: {"nimi_speech_voice": "chosen"},
    )
    monkeypatch.setattr(narration, "speak_with_settings", synthesize)
    cache = {}
    for language in ("en", "zh"):
        clips = asyncio.run(narration.narrate([NarrationLine("s1", "Hello")], language, cache=cache))
        assert clips["s1"].audio == b"clip"
    assert calls == [("Hello", "chosen")]


def test_unconfigured_nimi_speech_keeps_captions_without_dispatch(monkeypatch):
    async def unavailable():
        return False

    from unittest.mock import AsyncMock

    synthesize = AsyncMock()
    monkeypatch.setattr(narration, "_nimi_tts_ready", unavailable)
    monkeypatch.setattr(narration, "speak_with_settings", synthesize)
    clips = asyncio.run(narration.narrate([NarrationLine("s1", "Welcome.")], "en"))
    synthesize.assert_not_awaited()
    assert clips["s1"].audio is None
    assert clips["s1"].captions == [(0, "Welcome.")]
