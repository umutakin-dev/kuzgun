"""The voice catalogue, and the language each voice belongs to.

Kept clear of torch so it can be imported — and tested — without the CUDA
stack, the same reason alignment.py exists.
"""

# Kokoro's lang_code selects the grapheme-to-phoneme conversion, and a voice id
# carries its language in the first character. Handing a British voice American
# phonemes is not broken enough to notice at a glance, which is how it went
# unnoticed: George read every word with an American pronunciation (000032).
# Extended to all 9 Kokoro-82M v1.0 languages (000043).
LANGUAGES = {
    "a": "American English",
    "b": "British English",
    "e": "Spanish",
    "f": "French",
    "h": "Hindi",
    "i": "Italian",
    "j": "Japanese",
    "p": "Portuguese (Brazil)",
    "z": "Mandarin Chinese",
}

DEFAULT_LANGUAGE = "a"

VOICE_CATALOG = {
    # American English (en-us)
    "af_alloy": {"name": "Alloy", "language": "en-us", "gender": "female"},
    "af_aoede": {"name": "Aoede", "language": "en-us", "gender": "female"},
    "af_bella": {"name": "Bella", "language": "en-us", "gender": "female"},
    "af_heart": {"name": "Heart", "language": "en-us", "gender": "female"},
    "af_jessica": {"name": "Jessica", "language": "en-us", "gender": "female"},
    "af_kore": {"name": "Kore", "language": "en-us", "gender": "female"},
    "af_nicole": {"name": "Nicole", "language": "en-us", "gender": "female"},
    "af_nova": {"name": "Nova", "language": "en-us", "gender": "female"},
    "af_river": {"name": "River", "language": "en-us", "gender": "female"},
    "af_sarah": {"name": "Sarah", "language": "en-us", "gender": "female"},
    "af_sky": {"name": "Sky", "language": "en-us", "gender": "female"},
    "am_adam": {"name": "Adam", "language": "en-us", "gender": "male"},
    "am_echo": {"name": "Echo", "language": "en-us", "gender": "male"},
    "am_eric": {"name": "Eric", "language": "en-us", "gender": "male"},
    "am_fenrir": {"name": "Fenrir", "language": "en-us", "gender": "male"},
    "am_liam": {"name": "Liam", "language": "en-us", "gender": "male"},
    "am_michael": {"name": "Michael", "language": "en-us", "gender": "male"},
    "am_onyx": {"name": "Onyx", "language": "en-us", "gender": "male"},
    "am_puck": {"name": "Puck", "language": "en-us", "gender": "male"},
    "am_santa": {"name": "Santa", "language": "en-us", "gender": "male"},
    # British English (en-gb)
    "bf_alice": {"name": "Alice", "language": "en-gb", "gender": "female"},
    "bf_emma": {"name": "Emma", "language": "en-gb", "gender": "female"},
    "bf_isabella": {"name": "Isabella", "language": "en-gb", "gender": "female"},
    "bf_lily": {"name": "Lily", "language": "en-gb", "gender": "female"},
    "bm_daniel": {"name": "Daniel", "language": "en-gb", "gender": "male"},
    "bm_fable": {"name": "Fable", "language": "en-gb", "gender": "male"},
    "bm_george": {"name": "George", "language": "en-gb", "gender": "male"},
    "bm_lewis": {"name": "Lewis", "language": "en-gb", "gender": "male"},
    # Spanish (es)
    "ef_dora": {"name": "Dora", "language": "es", "gender": "female"},
    "em_alex": {"name": "Alex", "language": "es", "gender": "male"},
    "em_santa": {"name": "Santa", "language": "es", "gender": "male"},
    # French (fr)
    "ff_siwis": {"name": "Siwis", "language": "fr", "gender": "female"},
    # Hindi (hi)
    "hf_alpha": {"name": "Alpha", "language": "hi", "gender": "female"},
    "hf_beta": {"name": "Beta", "language": "hi", "gender": "female"},
    "hm_omega": {"name": "Omega", "language": "hi", "gender": "male"},
    "hm_psi": {"name": "Psi", "language": "hi", "gender": "male"},
    # Italian (it)
    "if_sara": {"name": "Sara", "language": "it", "gender": "female"},
    "im_nicola": {"name": "Nicola", "language": "it", "gender": "male"},
    # Japanese (ja) — requires optional `misaki[ja]` G2P extra
    "jf_alpha": {"name": "Alpha", "language": "ja", "gender": "female"},
    "jf_gongitsune": {"name": "Gongitsune", "language": "ja", "gender": "female"},
    "jf_nezumi": {"name": "Nezumi", "language": "ja", "gender": "female"},
    "jf_tebukuro": {"name": "Tebukuro", "language": "ja", "gender": "female"},
    "jm_kumo": {"name": "Kumo", "language": "ja", "gender": "male"},
    # Brazilian Portuguese (pt-br)
    "pf_dora": {"name": "Dora", "language": "pt-br", "gender": "female"},
    "pm_alex": {"name": "Alex", "language": "pt-br", "gender": "male"},
    "pm_santa": {"name": "Santa", "language": "pt-br", "gender": "male"},
    # Mandarin Chinese (zh) — requires optional `misaki[zh]` G2P extra
    "zf_xiaobei": {"name": "Xiaobei", "language": "zh", "gender": "female"},
    "zf_xiaoni": {"name": "Xiaoni", "language": "zh", "gender": "female"},
    "zf_xiaoxiao": {"name": "Xiaoxiao", "language": "zh", "gender": "female"},
    "zf_xiaoyi": {"name": "Xiaoyi", "language": "zh", "gender": "female"},
    "zm_yunjian": {"name": "Yunjian", "language": "zh", "gender": "male"},
    "zm_yunxi": {"name": "Yunxi", "language": "zh", "gender": "male"},
    "zm_yunxia": {"name": "Yunxia", "language": "zh", "gender": "male"},
    "zm_yunyang": {"name": "Yunyang", "language": "zh", "gender": "male"},
}


def language_for_voice(voice: str) -> str:
    """The Kokoro lang_code a voice should be synthesized with.

    Derived from the voice id rather than the catalogue, so a voice Kokoro
    ships but this catalogue has not caught up with still gets the right
    pronunciation instead of silently falling back to American.
    """
    code = (voice or "")[:1].lower()
    return code if code in LANGUAGES else DEFAULT_LANGUAGE


def language_name(code: str) -> str:
    return LANGUAGES.get(code, code)


def list_voices() -> list[dict]:
    return [
        {"id": vid, "name": info["name"], "language": info["language"], "gender": info["gender"]}
        for vid, info in VOICE_CATALOG.items()
    ]
