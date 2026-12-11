"""Narration timing and the generated voice module, without calling the TTS service."""

from __future__ import annotations

import asyncio

from deeptutor.agents.video_lesson import narration
from deeptutor.agents.video_lesson.narration import Clip, NarrationLine, estimate, voice_module


def test_estimate_spaces_captions_by_sentence() -> None:
    clip = estimate("先看结论。再看为什么！", "zh")
    assert [text for _, text in clip.captions] == ["先看结论。", "再看为什么！"]
    assert clip.captions[0][0] == 0 < clip.captions[1][0] < clip.frames
    assert clip.audio is None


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


def test_voice_module_inlines_audio() -> None:
    module = voice_module(
        {"s1": Clip("a。", 30, [(0, "a。")], b"ID3"), "s2": estimate("b。", "zh")}
    )
    assert module.startswith("export const VOICE = ")
    assert '"src": "data:audio/mpeg;base64,SUQz"' in module
    assert module.count('"src"') == 1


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


def test_settings_pcm_preserves_input_rate_and_channels(monkeypatch):
    from deeptutor.agents.video_lesson import narration

    calls = []

    async def synthesize(*args, **kwargs):
        return b"\0" * 3200, "audio/pcm;rate=16000;channels=2"

    async def convert(args, data):
        calls.append(args)
        return b"\0" * 4800

    monkeypatch.setattr("deeptutor.services.voice.synthesize_speech", synthesize)
    monkeypatch.setattr(narration, "_ffmpeg", convert)
    asyncio.run(narration.speak_with_settings("Hello"))
    assert calls[0][:8] == ["-f", "s16le", "-ar", "16000", "-ac", "2", "-i", "pipe:0"]


def test_ffmpeg_is_killed_and_reaped_when_cancelled(monkeypatch):
    from deeptutor.agents.video_lesson import narration

    class Process:
        returncode = None
        killed = waited = False

        async def communicate(self, data):
            raise asyncio.CancelledError

        def kill(self):
            self.killed = True

        async def wait(self):
            self.waited = True

    proc = Process()

    async def create(*args, **kwargs):
        return proc

    monkeypatch.setattr(asyncio, "create_subprocess_exec", create)

    async def check():
        try:
            await narration._ffmpeg([], b"audio")
        except asyncio.CancelledError:
            pass
        else:
            raise AssertionError("cancellation was swallowed")

    asyncio.run(check())
    assert proc.killed and proc.waited
